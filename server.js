/* server.js — 零依赖联机服务器：静态文件 + WebSocket(房间/对局) + 计时
 * 用法：node server.js [端口]（默认 8080）
 */
'use strict';
const http = require('http');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');

const XQ = require(path.join(__dirname, 'public/js/rules.js'));
const XQJ = require(path.join(__dirname, 'public/js/rules-jieqi.js'));

const PORT = +(process.argv[2] || process.env.PORT || 8080);
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.woff2': 'font/woff2',
};

const NAME_RE = /^[一-龥A-Za-z0-9_]{1,12}$/;
/* 可选头像白名单（emoji）；空/非白名单一律兜底 🧑 */
const AVATARS = ['😎', '🐯', '🦊', '🐼', '🐸', '🐵', '🦁', '🐰'];
const pickAvatar = (a) => AVATARS.includes(String(a || '')) ? String(a) : '🧑';
/* ---------- 用户存储与登录（node:sqlite 优先，JSON 兜底，保持零 npm 依赖）
 * 账号 = 唯一昵称 + 可选密码（scrypt 哈希；老用户未设密码则免密登录，平滑兼容） ---------- */
const crypto = require('crypto');
const userStore = (() => {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(__dirname, 'users.db'));
    db.exec('CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, token TEXT, created_at INTEGER, last_login INTEGER)');
    for (const col of ['pw_hash TEXT', 'pw_salt TEXT', 'avatar TEXT']) {   // 老库平滑迁移：补密码/头像列
      try { db.exec('ALTER TABLE users ADD COLUMN ' + col); } catch (e) {}
    }
    return {
      kind: 'sqlite',
      get(name) { const r = db.prepare('SELECT name, token, pw_hash, pw_salt, avatar FROM users WHERE name = ?').get(name); return r || null; },
      create(name, token, pwHash, pwSalt, avatar) {
        db.prepare('INSERT INTO users (name, token, created_at, last_login, pw_hash, pw_salt, avatar) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(name, token, Date.now(), Date.now(), pwHash || null, pwSalt || null, avatar || '🧑');
      },
      touch(name, token) {
        db.prepare('UPDATE users SET token = ?, last_login = ? WHERE name = ?').run(token, Date.now(), name);
      },
      setAvatar(name, avatar) {
        db.prepare('UPDATE users SET avatar = ? WHERE name = ?').run(avatar, name);
      },
    };
  } catch (e) {
    const uf = path.join(__dirname, 'users.json');
    let data = {};
    try { data = JSON.parse(fs.readFileSync(uf, 'utf8')); } catch (e2) {}
    return {
      kind: 'json',
      get(name) { return data[name] || null; },
      create(name, token, pwHash, pwSalt, avatar) {
        data[name] = { created: Date.now(), last: Date.now(), token, pwHash: pwHash || '', pwSalt: pwSalt || '', avatar: avatar || '🧑' };
        try { fs.writeFileSync(uf, JSON.stringify(data, null, 1)); } catch (e2) {}
      },
      touch(name, token) {
        if (data[name]) { data[name].token = token; data[name].last = Date.now(); }
        try { fs.writeFileSync(uf, JSON.stringify(data, null, 1)); } catch (e2) {}
      },
      setAvatar(name, avatar) {
        if (!data[name]) return;
        data[name].avatar = avatar;
        try { fs.writeFileSync(uf, JSON.stringify(data, null, 1)); } catch (e2) {}
      },
    };
  }
})();

/* 密码哈希：scrypt + 随机盐（node 内置） */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { hash: crypto.scryptSync(pw, salt, 32).toString('hex'), salt };
}
function verifyPassword(pw, hash, salt) {
  if (!hash || !salt) return true;   // 未设密码（老用户）：免密登录
  try {
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), crypto.scryptSync(String(pw || ''), salt, 32));
  } catch (e) { return false; }
}

function newToken() { return crypto.randomBytes(16).toString('hex'); }

/* ---------- Pikafish 引擎托管（线下辅助支招用，可选：缺文件时自动降级内置引擎） ---------- */
const { Pikafish } = require(path.join(__dirname, 'tools/pikafish-uci.js'));
const ENGINE_DIR = path.join(__dirname, 'engines', 'pikafish');
const pf = { eng: null, starting: null, lastFail: 0, queue: Promise.resolve() };
/* 引擎吃满机器：线程=逻辑核-4（留给 Node/浏览器），置换表 2GB */
const PF_THREADS = Math.max(1, require('os').cpus().length - 4);

function startPikafish() {
  if (pf.eng) return Promise.resolve(true);
  if (pf.starting) return pf.starting;
  if (Date.now() - pf.lastFail < 8000) return Promise.resolve(false);   // 失败后 8 秒内不重试
  pf.starting = new Promise((resolve) => {
    try {
      const eng = new Pikafish({
        exe: path.join(ENGINE_DIR, 'pikafish.exe'),
        nnue: path.join(ENGINE_DIR, 'pikafish.nnue'),
        threads: PF_THREADS, hash: 2048,
      });
      eng.start().then(() => {
        pf.eng = eng; pf.starting = null;
        console.log('[Pikafish] 引擎已就绪（' + PF_THREADS + ' 线程 / 2048MB 置换表，NNUE 已加载）');
        resolve(true);
      }).catch((e) => {
        pf.lastFail = Date.now(); pf.starting = null;
        console.error('[Pikafish] 启动失败:', e.message);
        resolve(false);
      });
    } catch (e) {
      pf.lastFail = Date.now(); pf.starting = null;
      resolve(false);
    }
  });
  return pf.starting;
}

function pikafishBestMove(fen, movetime, moves) {
  /* 局面合法性校验：双王在位 + 行棋方对手不被将军（违规局面会让引擎行为未定义） */
  let st = null;
  try { st = XQ.stateFromFEN(fen); } catch (e) { return Promise.reject(new Error('非法 FEN')); }
  if (st.kings[0] == null || st.kings[1] == null) return Promise.reject(new Error('局面缺少将/帅'));
  if (XQ.inCheck(st, -st.turn)) return Promise.reject(new Error('局面非法：行棋方对手正处于被将军状态'));

  const run = () => startPikafish().then((ok) => {
    if (!ok || !pf.eng) throw new Error('Pikafish 不可用');
    let timeoutId;
    const timeout = new Promise((_, rej) => {
      timeoutId = setTimeout(() => {
        /* 引擎卡死自愈：杀进程，下次请求自动重启 */
        try { pf.eng.stop(); } catch (e) {}
        pf.eng = null;
        rej(new Error('引擎搜索超时，已自动重启'));
      }, 20000);
    });
    return Promise.race([
      /* moves 是从标准开局出发的着法序列：必须配 startpos 重放，不能叠在当前 fen 上 */
      pf.eng.bestMove({
        fen: (moves && moves.length) ? XQ.START_FEN : fen,
        movetime, moves: moves || [],
      }).then((r) => { clearTimeout(timeoutId); return r; }),
      timeout,
    ]);
  });
  pf.queue = pf.queue.then(run, run);   // 引擎一次只算一步，串行化
  return pf.queue;
}

const fromUCI = (u) => {
  const f = u.charCodeAt(0) - 97, r = 9 - +u[1], t = u.charCodeAt(2) - 97, rr = 9 - +u[3];
  return [r * 9 + f, rr * 9 + t];
};

/* ---------- 静态文件 ---------- */
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  /* API：登录（POST /api/login {name, password?}）——已注册用户；未注册返回 not_found 由前端引导注册 */
  if (req.method === 'POST' && urlPath === '/api/login') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e4) req.destroy(); });
    req.on('end', () => {
      let name = '', password = '', avatar = '';
      try {
        const j = JSON.parse(body || '{}');
        name = String(j.name || '').trim();
        password = String(j.password || '');
        avatar = String(j.avatar || '');
      } catch (e) {}
      const bad = (error, code) => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error, code }));
      };
      if (!NAME_RE.test(name)) return bad('昵称需 1-12 位中文/字母/数字/下划线', 'bad_name');
      const u = userStore.get(name);
      if (!u) return bad('该昵称尚未注册，请点「注册新用户」', 'not_found');
      if (!verifyPassword(password, u.pw_hash, u.pw_salt)) return bad('密码错误，再试试', 'pass_wrong');
      /* 登录时带了合法头像 → 更新该用户头像（老用户重新登录不再丢选择） */
      const prevAvatar = u.avatar || '🧑';
      const finalAvatar = AVATARS.includes(avatar) ? avatar : prevAvatar;
      if (finalAvatar !== prevAvatar) userStore.setAvatar(name, finalAvatar);
      const token = newToken();
      userStore.touch(name, token);
      console.log('[用户] 登录：' + name + (finalAvatar !== prevAvatar ? '（头像更新 ' + prevAvatar + '→' + finalAvatar + '）' : ''));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, name, token, avatar: finalAvatar }));
    });
    return;
  }

  /* API：注册（POST /api/register {name, password?, avatar?}）——昵称唯一；密码可选（设了以后登录必输） */
  if (req.method === 'POST' && urlPath === '/api/register') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e4) req.destroy(); });
    req.on('end', () => {
      let name = '', password = '', avatar = '🧑';
      try {
        const j = JSON.parse(body || '{}');
        name = String(j.name || '').trim();
        password = String(j.password || '');
        avatar = pickAvatar(j.avatar);
      } catch (e) {}
      const bad = (error, code) => {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error, code }));
      };
      if (!NAME_RE.test(name)) return bad('昵称需 1-12 位中文/字母/数字/下划线', 'bad_name');
      if (userStore.get(name)) return bad('该昵称已注册，请直接登录', 'exists');
      if (password.length > 64) return bad('密码最长 64 位', 'bad_pass');
      const token = newToken();
      const pw = password ? hashPassword(password) : { hash: null, salt: null };
      userStore.create(name, token, pw.hash, pw.salt, avatar);
      console.log('[用户] 新注册：' + name + (password ? '（已设密码）' : '（免密）'));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, name, token, isNew: true, avatar }));
    });
    return;
  }

  /* API：等待中的房间列表（GET /api/rooms） */
  if (req.method === 'GET' && urlPath === '/api/rooms') {
    const list = [];
    for (const r of rooms.values()) {
      if (r.status !== 'waiting') continue;
      if (r.resuming) continue;                // 暂停恢复中的房间只允许原玩家进，不对外展示
      if (r.red && r.black) continue;          // 双方已就座（准备中），不可加入
      const host = (r.red || r.black || {}).name || '?';
      list.push({ id: r.id, host, gameType: r.gameType || 'xiangqi', createdAt: r.createdAt });
    }
    list.sort((a, b) => b.createdAt - a.createdAt);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ rooms: list.slice(0, 30) }));
    return;
  }

  /* API：我的暂停对局（GET /api/my-games?name=昵称） */
  if (req.method === 'GET' && urlPath === '/api/my-games') {
    const u = new URL(req.url, 'http://x');
    const name = String(u.searchParams.get('name') || '');
    const store = loadPausedStore();
    if (!store) {   // 读不了存档 ≠ 没有存档：绝不能拿空档覆盖清空
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: '存档暂时无法读取' }));
      return;
    }
    const before = Object.keys(store).length;
    prunePausedStore(store);
    if (Object.keys(store).length !== before) writePausedStore(store);   // 仅在 prune 真删了东西时落盘
    const games = [];
    for (const rec of Object.values(store)) {
      if (!rec || !rec.red || !rec.black || !Array.isArray(rec.moves)) continue;   // 坏记录跳过
      if (rec.red.name !== name && rec.black.name !== name) continue;
      games.push({
        room: rec.room,
        gameType: rec.gameType || 'xiangqi',
        redName: rec.red.name, blackName: rec.black.name,
        redAvatar: rec.red.avatar || '🧑', blackAvatar: rec.black.avatar || '🧑',
        moveCount: rec.moves.length,
        savedAt: rec.savedAt,
        remainMs: PAUSE_TTL - (Date.now() - rec.savedAt),
      });
    }
    games.sort((a, b) => b.savedAt - a.savedAt);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, games }));
    return;
  }

  /* API：皮卡鱼最佳着法（POST /api/bestmove  {fen, movetime?, hist?}）
   * hist = 从标准开局到 fen 的 UCI 着法序列：引擎带完整历史搜索，
   * 能识别重复局面判和——线下对弈里对手来回走同一着时，皮卡鱼会主动变着不追死循环 */
  if (req.method === 'POST' && urlPath === '/api/bestmove') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      let fen = '', movetime = 2000, hist = null;
      try {
        const j = JSON.parse(body || '{}');
        fen = String(j.fen || '');
        movetime = Math.min(8000, Math.max(200, +j.movetime || 2000));
        if (Array.isArray(j.hist)) {
          const list = [];
          for (const u of j.hist.slice(-400)) {
            if (typeof u === 'string' && /^[a-i][0-9][a-i][0-9]$/.test(u)) list.push(u);
          }
          /* 回放校验：hist 必须能从标准开局合法走到 fen，防不同步时引擎算错局面 */
          try {
            const st2 = XQ.stateFromFEN(XQ.START_FEN);
            let ok = true;
            for (const u of list) {
              const [fs, ts] = fromUCI(u);
              const m = XQ.encode(fs, ts);
              if (!XQ.legalMoves(st2).includes(m)) { ok = false; break; }
              XQ.make(st2, m);
            }
            if (ok && XQ.toFEN(st2) === fen) hist = list;
          } catch (e) { /* 校验失败按无历史处理 */ }
        }
      } catch (e) { /* 忽略，按空参处理 */ }
      if (!fen) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '缺少 fen' }));
        return;
      }
      pikafishBestMove(fen, movetime, hist && hist.length ? hist : null).then((r) => {
        let out = { bestmove: r.bestmove, score: r.score, depth: r.depth, kind: r.kind || 'cp', legal: false };
        try {
          const st = XQ.stateFromFEN(fen);
          const [fsq, tsq] = fromUCI(r.bestmove);
          if (XQ.legalMoves(st).includes(XQ.encode(fsq, tsq))) {
            out.legal = true;
            out.from = fsq; out.to = tsq;
            out.notation = XQ.moveToChinese(st, XQ.encode(fsq, tsq));
          }
        } catch (e) { /* 校验失败按非法处理 */ }
        /* 主变着法序列（沙盘推演用）：逐个换算坐标与中文记谱 */
        if (Array.isArray(r.pv) && r.pv.length) {
          try {
            const pst = XQ.stateFromFEN(fen);
            out.pv = [];
            for (const u of r.pv) {
              const [pf, pt] = fromUCI(u);
              const pm = XQ.encode(pf, pt);
              if (!XQ.legalMoves(pst).includes(pm)) break;
              out.pv.push({ from: pf, to: pt, notation: XQ.moveToChinese(pst, pm), cap: pst.board[pt] || 0 });
              XQ.make(pst, pm);
            }
          } catch (e) { /* PV 换算失败不影响主结果 */ }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
      }).catch((e) => {
        const bad = /非法|缺少|无合法/.test(e.message || '');
        res.writeHead(bad ? 400 : 503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: e.message || 'engine unavailable' }));
      });
    });
    return;
  }

  if (urlPath === '/') urlPath = '/index.html';
  const file = path.normalize(path.join(PUBLIC, urlPath));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',   // 开发迭代频繁，强制浏览器每次校验新文件
    });
    res.end(data);
  });
});

/* ---------- WebSocket（RFC6455 子集：text 帧 + ping/pong + close） ---------- */
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsAccept(key) { return crypto.createHash('sha1').update(key + GUID).digest('base64'); }

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2); header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10); header[1] = 127; header.writeUInt32BE(0, 2); header.writeUInt32BE(len, 6);
  }
  header[0] = 0x80 | opcode;
  return Buffer.concat([header, payload]);
}

class WSConn {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragments = null;
    this.fragOpcode = 0;
    this.alive = true;
    this.onmessage = null;
    this.onclose = null;
    socket.on('data', d => this._feed(d));
    const end = () => this._closed();
    socket.on('close', end); socket.on('error', end); socket.on('end', end);
  }
  _closed() {
    if (!this.alive) return;
    this.alive = false;
    if (this.onclose) this.onclose();
  }
  _feed(data) {
    this.buffer = Buffer.concat([this.buffer, data]);
    while (this.alive) {
      const b = this.buffer;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = b.readUInt32BE(6); off = 10; }
      let mask = null;
      if (masked) { if (b.length < off + 4) return; mask = b.slice(off, off + 4); off += 4; }
      if (b.length < off + len) return;
      let payload = b.slice(off, off + len);
      if (mask) {
        const out = Buffer.alloc(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      }
      this.buffer = b.slice(off + len);

      if (opcode === 0x8) { this.close(); return; }
      if (opcode === 0x9) { this.socket.write(encodeFrame(0xA, payload)); continue; }  // ping→pong
      if (opcode === 0xA) continue;

      if (!fin) {
        if (opcode !== 0) this.fragOpcode = opcode;
        this.fragments = this.fragments ? Buffer.concat([this.fragments, payload]) : payload;
        continue;
      }
      let whole = payload;
      if (this.fragments) { whole = Buffer.concat([this.fragments, payload]); this.fragments = null; }
      const op = opcode !== 0 ? opcode : this.fragOpcode;
      if (op === 0x1 || op === 0x2) {
        let text;
        try { text = whole.toString('utf8'); } catch (e) { this.close(); return; }
        if (text.length > 64 * 1024) { this.close(); return; }
        if (this.onmessage) this.onmessage(text);
      }
    }
  }
  send(text) {
    if (!this.alive) return;
    try { this.socket.write(encodeFrame(0x1, Buffer.from(String(text), 'utf8'))); } catch (e) { this._closed(); }
  }
  close() {
    if (!this.alive) return;
    try { this.socket.write(encodeFrame(0x8, Buffer.alloc(0))); } catch (e) {}
    this.socket.end();
    this._closed();
  }
}

/* ---------- 房间 ---------- */
const rooms = new Map();       // roomId → room
const playerMap = new Map();   // playerId → {room, seat}

/* ---------- 暂停对局存档（rooms-store.json，原子写，7 天过期） ---------- */
const STORE_FILE = path.join(__dirname, 'rooms-store.json');
const PAUSE_TTL = 7 * 24 * 3600 * 1000;

function loadPausedStore() {
  let raw;
  try {
    raw = fs.readFileSync(STORE_FILE, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return {};   // 还没存过档：空档
    console.error('[存档] 读取失败:', e.message);
    return null;                          // 存在但读不了：调用方不得当空档写回
  }
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('顶层不是对象');
    return j;
  } catch (e) {
    console.error('[存档] 解析失败:', e.message);
    return null;
  }
}
function writePausedStore(store) {
  const tmp = STORE_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(store, null, 1));
    fs.renameSync(tmp, STORE_FILE);
    return true;
  } catch (e) {
    console.error('[存档] 写入失败:', e.message);
    return false;
  }
}
function prunePausedStore(store) {
  const now = Date.now();
  for (const k of Object.keys(store)) {
    if (!store[k] || now - (store[k].savedAt || 0) > PAUSE_TTL) delete store[k];
  }
  return store;
}
function savePausedRoom(room) {
  const store = loadPausedStore();
  if (!store) { console.error('[存档] 存档暂时无法读取，本次暂停不保存'); return false; }
  prunePausedStore(store);
  const rec = {
    room: room.id,
    gameType: room.gameType || 'xiangqi',
    fen: XQ.toFEN(room.st),
    moves: room.moveList.slice(),
    notations: room.notationList.slice(),
    clocks: { red: room.clockRed, black: room.clockBlack },
    red: { name: room.red.name, avatar: room.red.avatar || '🧑' },
    black: { name: room.black.name, avatar: room.black.avatar || '🧑' },
    savedAt: Date.now(),
  };
  if (room.gameType === 'jieqi' && room.st && room.st.jq) {
    /* layout 是暗子初始身份（整局不变），hidden 是当前暗置位图，idlePlies 供核对；
     * 恢复时按 layout 重建初始 hidden 再重放 moves，hidden 会被逐步翻回当前状态 */
    rec.jieqi = {
      layout: room.st.jq.layout ? Array.from(room.st.jq.layout) : [],
      hidden: Array.from(room.st.jq.hidden),
      idlePlies: room.st.jq.idlePlies,
    };
  }
  store[room.id] = rec;
  return writePausedStore(store);
}
function removePausedRoom(roomId) {
  const store = loadPausedStore();
  if (!store || !store[roomId]) return;
  delete store[roomId];
  writePausedStore(store);
}

const ROOM_TTL = 24 * 3600 * 1000;      // 空房间保留时长
const BASE_TIME = 15 * 60 * 1000;       // 每方 15 分钟包干
const INC_TIME = 30 * 1000;             // 每步加 30 秒
const DISCONNECT_GRACE = 60 * 1000;     // 掉线宽限

let nextId = 1;
function newRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do { id = ''; for (let i = 0; i < 4; i++) id += chars[(Math.random() * chars.length) | 0]; } while (rooms.has(id));
  return id;
}

function newPlayerId() { return 'p' + (nextId++) + '-' + Math.random().toString(36).slice(2, 7); }

function roomSnapshot(room) {
  const snap = {
    t: 'room', room: room.id,
    gameType: room.gameType || 'xiangqi',   // xiangqi | jieqi（房间池隔离 + 客户端渲染分流）
    fen: XQ.toFEN(room.st),
    turn: room.st.turn,
    moveCount: room.moveList.length,
    red: { id: room.red ? room.red.id : null, name: room.red ? room.red.name : null, avatar: room.red ? (room.red.avatar || '🧑') : null, online: !!room.redConn },
    black: { id: room.black ? room.black.id : null, name: room.black ? room.black.name : null, avatar: room.black ? (room.black.avatar || '🧑') : null, online: !!room.blackConn },
    clocks: { red: room.clockRed, black: room.clockBlack },
    status: room.status,           // waiting | readying | playing | over
    ready: room.ready || null,
    result: room.result || null,   // {winner:1|-1|0, reason}
    drawOffer: room.drawOffer || null,
    undoOffer: room.undoOffer || null,
    lastMove: room.lastMove || null,
    notations: room.notationList,
    you: undefined,
  };
  if (room.gameType === 'jieqi') {
    snap.jieqi = true;
    /* 暗子位图是双方共同可见信息（不含真实身份 layout）；未开局（无 st.jq）时省略 */
    if (room.st && room.st.jq) snap.hidden = Array.from(room.st.jq.hidden);
  }
  return snap;
}

function broadcast(room, obj, exceptId) {
  for (const p of [room.red, room.black]) {
    if (!p) continue;
    const conn = p.id === (room.red && room.red.id) ? room.redConn : room.blackConn;
    if (!conn) continue;
    if (exceptId && p.id === exceptId) continue;
    const msg = Object.assign({}, obj);
    msg.you = p.id;
    conn.send(JSON.stringify(msg));
  }
}

function seatOf(room, playerId) {
  if (room.red && playerId === room.red.id) return 1;
  if (room.black && playerId === room.black.id) return -1;
  return 0;
}

function bothOnline(room) { return !!room.redConn && !!room.blackConn; }

function identityError(msg) {
  const name = String(msg.name || '');
  if (!NAME_RE.test(name)) return '昵称需 1-12 位中文/字母/数字/下划线';
  const u = userStore.get(name);
  if (u && u.token && msg.token && u.token !== msg.token) return '该昵称已在其他设备登录';
  return null;
}

function enterReadying(room, pendingSwap) {
  if (room.status !== 'waiting' && room.status !== 'over') return;
  room.status = 'readying';
  room.pendingSwap = !!pendingSwap;
  room.ready = { 1: false, '-1': false };
  room.pauseOffer = null;   // 跨局/跨阶段残留的暂停请求一律作废
  if (room.aiPlayerId) room.ready[aiSeatOf(room) === 1 ? 1 : -1] = true;   // AI 自动准备
  broadcast(room, Object.assign(roomSnapshot(room), { t: 'readying' }));
}

function startGame(room, swapSides, resume) {
  const isJieqi = room.gameType === 'jieqi';
  if (resume) {
    room.status = 'playing';
    room.result = null; room.drawOffer = null; room.undoOffer = null;
    room.ready = { 1: false, '-1': false };
    room.resuming = false; room.pauseOffer = null;
    room.turnStart = Date.now();
    removePausedRoom(room.id);   // 已恢复开赛，存档作废
    const startMsg = {
      t: 'start', gameType: room.gameType || 'xiangqi',
      fen: XQ.toFEN(room.st), red: room.red.name, black: room.black.name,
      redId: room.red.id, blackId: room.black.id,
      redAvatar: room.red.avatar || '🧑', blackAvatar: room.black.avatar || '🧑',
      clocks: { red: room.clockRed, black: room.clockBlack },
      notations: room.notationList, lastMove: room.lastMove,
    };
    if (isJieqi) { startMsg.jieqi = true; startMsg.hidden = room.st.jq ? Array.from(room.st.jq.hidden) : []; }
    broadcast(room, startMsg);
    if (isJieqi) sendEaten(room);   // 恢复局：吃子区跟着补发（双方视角不同）
    console.log(`[房间 ${room.id}] 暂停对局恢复：${room.red.name}(红) vs ${room.black.name}(黑)，已走 ${room.moveList.length} 步`);
    return;
  }
  if (swapSides && room.red && room.black) {
    const t = room.red; room.red = room.black; room.black = t;
    const tc = room.redConn; room.redConn = room.blackConn; room.blackConn = tc;
  }
  /* 揭棋：每局重新随机暗置（帅/将明置，其余 15+15 子洗牌暗放）；
   * stateFromJieqi 复用同一 hidden 引用，room.jq.hidden === room.st.jq.hidden */
  let jieqiHidden = null;
  if (isJieqi) {
    const { layout, hidden } = XQJ.shuffleLayout();
    room.jq = { layout, hidden };
    room.st = XQJ.stateFromJieqi(XQ.START_FEN, hidden, layout);
    jieqiHidden = Array.from(hidden);
  } else {
    room.jq = null;
    room.st = XQ.stateFromFEN(XQ.START_FEN);
  }
  room.moveList = [];
  room.notationList = [];
  room.lastMove = null;
  room.rep = [];   // 重复局面/长将判定用的逐着记录（key/mover/checked）
  room.eatLog = [];   // 揭棋吃子记录（按视角裁剪后发给双方）
  room.ready = { 1: false, '-1': false };
  room.pendingSwap = false;
  room.status = 'playing';
  room.result = null; room.drawOffer = null; room.undoOffer = null; room.rematch = null;
  room.pauseOffer = null;   // 新一局不继承上一局未处理的暂停请求
  room.disconnectAt = null;
  room.turnStart = Date.now();
  // 联机红先。开局随机换边由创建者决定是否开启；默认随机
  room.clockRed = BASE_TIME; room.clockBlack = BASE_TIME;
  const startMsg = { t: 'start', gameType: room.gameType || 'xiangqi', fen: XQ.toFEN(room.st), red: room.red.name, black: room.black.name, redId: room.red.id, blackId: room.black.id, redAvatar: room.red.avatar || '🧑', blackAvatar: room.black.avatar || '🧑', clocks: { red: room.clockRed, black: room.clockBlack } };
  if (isJieqi) { startMsg.jieqi = true; startMsg.hidden = jieqiHidden; }
  broadcast(room, startMsg);
  console.log(`[房间 ${room.id}] 对局开始：${room.red.name}(红) vs ${room.black.name}(黑)${isJieqi ? '（揭棋）' : ''}`);
  scheduleAiMove(room);
}

function endGame(room, winner, reason) {
  if (room.status === 'over') return;
  room.status = 'over';
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }
  room.result = { winner, reason };
  broadcast(room, { t: 'end', winner, reason, clocks: { red: room.clockRed, black: room.clockBlack } });
  console.log(`[房间 ${room.id}] 对局结束：胜方 ${winner}（${reason}）`);
}

function applyClockTick(room, now) {
  if (room.status !== 'playing' || !bothOnline(room)) return;
  const el = now - (room.turnStart || now);
  const turn = room.st.turn;
  if (turn === 1) room.clockRed = Math.max(0, room.clockRed - el);
  else room.clockBlack = Math.max(0, room.clockBlack - el);
  room.turnStart = now;
  if (room.clockRed <= 0) endGame(room, -1, 'timeout');
  else if (room.clockBlack <= 0) endGame(room, 1, 'timeout');
}

function handleMove(room, playerId, from, to) {
  if (room.status !== 'playing') return { error: '对局未在进行中' };
  const seat = seatOf(room, playerId);
  if (seat === 0) return { error: '你不是本局玩家' };
  if (room.st.turn !== seat) return { error: '还没轮到你走' };
  const now = Date.now();
  applyClockTick(room, now);
  const m = XQ.encode(from, to);
  const legal = XQ.legalMoves(room.st);
  if (!legal.includes(m)) return { error: '不合法着法' };
  const notation = XQ.moveToChinese(room.st, m);
  const cap = room.st.board[to];
  XQ.make(room.st, m);
  room.moveList.push(m);
  room.notationList.push(notation);
  room.lastMove = { from, to };
  room.drawOffer = null; room.undoOffer = null;

  // 计时：落子方加时
  if (seat === 1) { room.clockRed = Math.min(BASE_TIME * 2, room.clockRed + INC_TIME); }
  else { room.clockBlack = Math.min(BASE_TIME * 2, room.clockBlack + INC_TIME); }
  room.turnStart = Date.now();

  const st1 = XQ.status(room.st);
  const checked = XQ.inCheck(room.st, room.st.turn);
  /* 同一局面第三次出现：长将方判负，否则重复局面判和（将死/困毙优先） */
  const rv = recordRep(room, seat, XQ.toFEN(room.st) + '|' + room.st.turn, checked);
  let end = null;
  if (st1.over) {
    room.status = 'over';
    room.result = { winner: st1.winner, reason: st1.reason };
    end = { winner: st1.winner, reason: st1.reason, mateType: (st1.reason === 'checkmate' ? XQ.detectMateType(room.st) : null) };
  } else if (rv) {
    room.status = 'over';
    room.result = { winner: rv.winner, reason: rv.reason };
    end = { winner: rv.winner, reason: rv.reason, mateType: null };
  }
  broadcast(room, {
    t: 'move', from, to, notation, fen: XQ.toFEN(room.st), cap: cap || 0,
    checked, end,
    clocks: { red: room.clockRed, black: room.clockBlack },
  });
  if (end) console.log(`[房间 ${room.id}] ${end.winner === 1 ? '红' : end.winner === -1 ? '黑' : '和'}胜（${end.reason}${end.mateType ? '·' + end.mateType : ''}）`);
  else scheduleAiMove(room);   // AI 房间：轮到电脑则应招
  return {};
}

/* 揭棋走子：暗子按占位角色行棋、落点翻开；被吃暗子的真实身份只私发吃方。
 * 与 handleMove 的差异：合法着用 legalMovesJ、落子用 makeJ、结束用 statusJ。 */
function handleMoveJ(room, playerId, from, to) {
  if (room.status !== 'playing') return { error: '对局未在进行中' };
  const seat = seatOf(room, playerId);
  if (seat === 0) return { error: '你不是本局玩家' };
  if (room.st.turn !== seat) return { error: '还没轮到你走' };
  const now = Date.now();
  applyClockTick(room, now);
  const m = XQ.encode(from, to);
  const legal = XQJ.legalMovesJ(room.st);
  if (!legal.includes(m)) return { error: '不合法着法' };
  /* make 前采样：落点是否暗子；暗子被吃的「真实身份」取 room.jq.layout[to]
   * （makeJ 返回的 cap 只是落点占位角色，不是真实身份） */
  const wasDark = !!room.st.jq.hidden[to];
  let trueCap = wasDark ? (room.jq && room.jq.layout ? room.jq.layout[to] : 0) : room.st.board[to];
  const notation = XQ.moveToChinese(room.st, m);
  const { cap, flip } = XQJ.makeJ(room.st, m);
  if (wasDark && !trueCap) trueCap = cap;   // 无身份信息时兜底（理论上不会发生）
  room.moveList.push(m);
  room.notationList.push(notation);
  room.lastMove = { from, to };
  room.drawOffer = null; room.undoOffer = null;

  // 计时：落子方加时
  if (seat === 1) { room.clockRed = Math.min(BASE_TIME * 2, room.clockRed + INC_TIME); }
  else { room.clockBlack = Math.min(BASE_TIME * 2, room.clockBlack + INC_TIME); }
  room.turnStart = Date.now();

  const st1 = XQJ.statusJ(room.st);   // idlePlies 判和只看 st.jq.idlePlies（唯一真相）
  /* 将军判定必须用 inCheckJ：明仕出宫/明相过河的斜将 XQ.inCheck 识别不了 */
  const checked = XQJ.inCheckJ(room.st, room.st.turn);
  /* 重复局面键要带暗置位图：盘面+hidden+轮走方都相同才等价（期间无吃无翻，双方信息也相同） */
  const rv = recordRep(room, seat, XQ.toFEN(room.st) + '|' + room.st.jq.hidden.join('') + '|' + room.st.turn, checked);
  let end = null;
  if (st1.over) {
    room.status = 'over';
    room.result = { winner: st1.winner, reason: st1.reason };
    end = { winner: st1.winner, reason: st1.reason, mateType: (st1.reason === 'checkmate' ? XQ.detectMateType(room.st) : null) };
  } else if (rv) {
    room.status = 'over';
    room.result = { winner: rv.winner, reason: rv.reason };
    end = { winner: rv.winner, reason: rv.reason, mateType: null };
  }
  broadcast(room, {
    t: 'move', from, to, notation, fen: XQ.toFEN(room.st),
    cap: wasDark ? 0 : (cap || 0),   // 吃暗子不广播占位角色，避免被误认成真实身份
    checked, end,
    flip: flip ? { sq: to, piece: flip } : null,
    hidden: Array.from(room.st.jq.hidden),   // 整张暗子位图同步（客户端靠它渲染背面）
    clocks: { red: room.clockRed, black: room.clockBlack },
  });
  /* 吃子：写入吃子区并按视角发送（自己被吃的暗子只显示背面，身份不泄漏） */
  if (cap) {
    if (!room.eatLog) room.eatLog = [];
    room.eatLog.push({ mover: seat, piece: wasDark ? trueCap : cap, dark: wasDark });
    sendEaten(room);
  }
  /* 吃暗子：真实身份只告知吃方，对方收不到任何带身份的字段 */
  if (wasDark && cap) {
    const moverConn = seat === 1 ? room.redConn : room.blackConn;
    if (moverConn) moverConn.send(JSON.stringify({ t: 'jieqi-capture', sq: to, piece: trueCap, you: playerId }));
  }
  if (end) console.log(`[房间 ${room.id}] ${end.winner === 1 ? '红' : end.winner === -1 ? '黑' : '和'}胜（${end.reason}${end.mateType ? '·' + end.mateType : ''}）`);
  return {};
}

/* 皮卡鱼对 FEN 的合法性校验比「揭棋有效棋面」严格。以下三类局面会让皮卡鱼
 * CRITICAL ERROR 且不返回 bestmove，桥接层只能干等 20 秒超时并重启引擎（期间
 * 全局引擎队列被占，其它房间的 AI 应招/分析全被拖后）：
 *   1) 每方兵种数量超限（最多 1 将 / 2 仕 / 2 相 / 2 马 / 2 车 / 2 炮 / 5 兵）；
 *   2) 仕/士、相/象不在标准合法点（揭棋明仕可出宫、明相可过河，翻子也可能落到
 *      非标准点；皮卡鱼只认九宫 5 点 / 本方 7 个相眼）；
 *   3) 兵/卒不在标准可到达点（揭棋翻子可能落到兵后方，或未过河时的奇数列）。
 * 提前判定，快速回 error 让客户端走本地兜底支招（设计⑤：皮卡鱼不可用回退内置引擎）。 */
const JQ_ADVISOR_SQ = {
  1: new Set([84, 86, 76, 66, 68]),    // 红仕：九宫 5 点
  '-1': new Set([3, 5, 13, 21, 23]),   // 黑士：九宫 5 点
};
const JQ_BISHOP_SQ = {
  1: new Set([83, 87, 63, 67, 71, 47, 51]),    // 红相：本方 7 个相眼
  '-1': new Set([2, 6, 18, 22, 26, 38, 42]),   // 黑象：本方 7 个象眼
};
function jieqiFenEngineSafe(st) {
  const LIMIT = [0, 1, 2, 2, 2, 2, 2, 5];
  const cnt = new Int8Array(15);
  for (let sq = 0; sq < 90; sq++) {
    const p = st.board[sq];
    if (!p) continue;
    const t = p > 0 ? p : -p;
    const side = p > 0 ? 1 : -1;
    if (++cnt[(side === 1 ? 0 : 7) + t] > LIMIT[t]) return false;
    if (t === 2) {
      if (!JQ_ADVISOR_SQ[side].has(sq)) return false;
    } else if (t === 3) {
      if (!JQ_BISHOP_SQ[side].has(sq)) return false;
    } else if (t === 7) {
      const row = (sq / 9) | 0, col = sq % 9;
      if (side === 1) { if (row > 6 || (row >= 5 && (col & 1))) return false; }   // 红兵：0-4 行任意列，5-6 行仅偶数列
      else { if (row < 3 || (row <= 4 && (col & 1))) return false; }              // 黑卒：5-9 行任意列，3-4 行仅偶数列
    }
  }
  return true;
}

function createRoom(name, wantsRed, gameType) {
  const id = newRoomId();
  const room = {
    id, createdAt: Date.now(), status: 'waiting',
    gameType: gameType === 'jieqi' ? 'jieqi' : 'xiangqi',   // 房间池隔离：揭棋/象棋互不匹配
    red: null, black: null, redConn: null, blackConn: null,
    st: XQ.stateFromFEN(XQ.START_FEN), moveList: [], notationList: [],
    jq: null,   // 揭棋：{layout, hidden}；hidden 与 st.jq.hidden 同一份引用
    lastMove: null, result: null, drawOffer: null, undoOffer: null,
    clockRed: BASE_TIME, clockBlack: BASE_TIME, turnStart: 0,
    aiPlayerId: null, aiTimer: null,
    ready: { 1: false, '-1': false }, pendingSwap: false,
  };
  rooms.set(id, room);
  return room;
}

/* ---------- 皮卡鱼电脑玩家（房间人数不足时可加 AI 对手） ---------- */
function aiInRoom(room) { return !!room.aiPlayerId; }
function aiSeatOf(room) { return room.aiPlayerId ? seatOf(room, room.aiPlayerId) : 0; }

function scheduleAiMove(room) {
  if (!room.aiPlayerId || room.status !== 'playing') return;
  if (aiSeatOf(room) !== room.st.turn) return;
  if (room.aiTimer) clearTimeout(room.aiTimer);
  room.aiTimer = setTimeout(() => {
    if (!room.aiPlayerId || room.status !== 'playing' || aiSeatOf(room) !== room.st.turn) return;
    const fen = XQ.toFEN(room.st);
    const finish = (f, t) => {
      if (!room.aiPlayerId || room.status !== 'playing') return;
      const res = handleMove(room, room.aiPlayerId, f, t);
      if (res.error) console.error(`[房间 ${room.id}] AI 走子被拒:`, res.error);
      else scheduleAiMove(room);   // 连续两步都是 AI（不可能，但保险）
    };
    pikafishBestMove(fen, 900).then((r) => {
      if (r.legal) { const [f, t] = fromUCI(r.bestmove); finish(f, t); }
      else {
        const ms = XQ.legalMoves(room.st);
        const m = ms[(Math.random() * ms.length) | 0];
        finish(XQ.mFrom(m), XQ.mTo(m));
      }
    }).catch(() => {
      const ms = XQ.legalMoves(room.st);
      if (!ms.length) return;
      const m = ms[(Math.random() * ms.length) | 0];
      finish(XQ.mFrom(m), XQ.mTo(m));
    });
  }, 700);
}

/* 记录一步「走子后的局面键 / 走子方 / 是否将军」，并做重复局面裁决。
 * 普通与揭棋共用（揭棋的 key 还要带暗置位图，由调用方拼好）。
 * 返回 null 或 {winner, reason}。 */
function recordRep(room, mover, key, checked) {
  if (!room.rep) room.rep = [];
  room.rep.push({ key, mover, checked });
  return XQ.repVerdict(room.rep);
}

/* 吃子区按视角发送：自己吃到的都显示真实身份；自己被吃掉的暗子只给「暗」标记，不发身份 */
function sendEaten(room) {
  const log = room.eatLog || [];
  for (const seat of [1, -1]) {
    const conn = seat === 1 ? room.redConn : room.blackConn;
    if (!conn) continue;
    const mine = [], opp = [];
    for (const e of log) {
      if (e.mover === seat) mine.push({ piece: e.piece, dark: false });
      else opp.push({ piece: e.dark ? 0 : e.piece, dark: e.dark });
    }
    conn.send(JSON.stringify({ t: 'eaten', mine, opp }));
  }
}

function performUndo(room) {
  const isJieqi = room.gameType === 'jieqi';
  const steps = Math.min(2, room.moveList.length);
  for (let i = 0; i < steps; i++) {
    if (isJieqi) XQJ.unmakeJ(room.st); else XQ.unmake(room.st);
    room.moveList.pop(); room.notationList.pop();
  }
  if (room.rep) room.rep.length = Math.min(room.rep.length, room.moveList.length);   // 悔棋同步裁掉重复局面记录
  room.status = 'playing';
  room.result = null; room.drawOffer = null; room.undoOffer = null;
  room.lastMove = room.moveList.length ? { from: XQ.mFrom(room.moveList[room.moveList.length - 1]), to: XQ.mTo(room.moveList[room.moveList.length - 1]) } : null;
  room.turnStart = Date.now();
  const undoMsg = { t: 'undo', fen: XQ.toFEN(room.st), moveCount: room.moveList.length, notations: room.notationList, lastMove: room.lastMove };
  if (isJieqi) undoMsg.hidden = Array.from(room.st.jq.hidden);
  broadcast(room, undoMsg);
}

/* ---------- 消息处理 ---------- */
function route(conn, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }
  const pid = conn.playerId;

  switch (msg.t) {
    case 'create': {
      const idErr = identityError(msg);
      if (idErr) { conn.send(JSON.stringify({ t: 'error', error: idErr })); break; }
      const name = String(msg.name || '玩家').slice(0, 20);
      const room = createRoom(name, true, msg.gameType);
      const avatar = pickAvatar((userStore.get(name) || {}).avatar);
      const player = { id: newPlayerId(), name, avatar };
      // 等待第二个玩家：创建者持红
      room.red = player;
      room.redConn = conn;
      conn.playerId = player.id;
      conn.roomId = room.id;
      playerMap.set(player.id, { room: room.id, seat: 1 });
      conn.send(JSON.stringify(Object.assign(roomSnapshot(room), { t: 'created', you: player.id })));
      console.log(`[房间 ${room.id}] ${name} 创建房间`);
      break;
    }
    case 'join': {
      const roomId = String(msg.room || '').toUpperCase();
      const room = rooms.get(roomId);
      if (!room) { conn.send(JSON.stringify({ t: 'error', error: '房间不存在' })); break; }
      if (room.resuming) {
        // 恢复等待期的原玩家刷新/断线重连：统一转给 resume-room（原玩家放行、第三方仍被拒）
        route(conn, JSON.stringify({ t: 'resume-room', room: roomId, name: msg.name, token: msg.token }));
        break;
      }
      /* 玩法池隔离：揭棋房只接受 gameType:'jieqi'，象棋房只接受缺省/'xiangqi'。
       * 已在座玩家的断线重连（带原 playerId）放行，避免旧客户端漏带字段连不回来 */
      {
        const roomType = room.gameType || 'xiangqi';
        const joinType = String(msg.gameType || 'xiangqi') === 'jieqi' ? 'jieqi' : 'xiangqi';
        const seatRejoin = !!msg.playerId && (msg.playerId === (room.red && room.red.id) || msg.playerId === (room.black && room.black.id));
        if (!seatRejoin && roomType !== joinType) {
          conn.send(JSON.stringify({ t: 'error', error: '房间玩法不匹配' }));
          break;
        }
      }
      if (room.black && room.blackConn) {
        // 旁观者或重连失败：先看是否能凭旧 id 认领空位
        const claimSeat = (p, id) => p && p.id === id && !((p.id === room.red.id) ? room.redConn : room.blackConn);
        if (!(claimSeat(room.red, msg.playerId) || claimSeat(room.black, msg.playerId))) {
          conn.send(JSON.stringify({ t: 'error', error: '房间已满' }));
          break;
        }
      }
      // 重连：同 playerId
      if (msg.playerId && (msg.playerId === (room.red && room.red.id) || msg.playerId === (room.black && room.black.id))) {
        const seat = msg.playerId === room.red.id ? 1 : -1;
        if (seat === 1) room.redConn = conn; else room.blackConn = conn;
        conn.playerId = msg.playerId; conn.roomId = room.id;
        conn.send(JSON.stringify(Object.assign(roomSnapshot(room), { t: 'rejoined', you: msg.playerId })));
        if (room.gameType === 'jieqi') sendEaten(room);   // 重连补发吃子区（重连者可能刷新丢了页面状态）
        broadcast(room, { t: 'peer-online' });
        if (room.status === 'playing' && bothOnline(room)) room.turnStart = Date.now();
        console.log(`[房间 ${room.id}] ${msg.playerId} 重连`);
        break;
      }
      const idErr = identityError(msg);
      if (idErr) { conn.send(JSON.stringify({ t: 'error', error: idErr })); break; }
      const name = String(msg.name || '玩家').slice(0, 20);
      // 同名双人会导致暂停存档按名字判座时两人都判成红方、黑位永远空（恢复死局），从源头禁止
      if (room.red && name === room.red.name && !room.black) {
        conn.send(JSON.stringify({ t: 'error', error: '昵称与房主相同，请换一个昵称再加入' }));
        break;
      }
      const avatar = pickAvatar((userStore.get(name) || {}).avatar);
      const player = { id: newPlayerId(), name, avatar };
      if (!room.red) { room.red = player; room.redConn = conn; }
      else { room.black = player; room.blackConn = conn; }
      conn.playerId = player.id;
      conn.roomId = room.id;
      playerMap.set(player.id, { room: room.id, seat: seatOf(room, player.id) });
      conn.send(JSON.stringify(Object.assign(roomSnapshot(room), { t: 'joined', you: player.id })));
      if (room.status === 'waiting' && room.red && room.black && room.redConn && room.blackConn) {
        enterReadying(room, false);   // 双方就座 → 等待双方准备
      } else if (room.status === 'playing' && bothOnline(room)) room.turnStart = Date.now();
      break;
    }
    case 'ready': {
      const room = rooms.get(conn.roomId);
      if (!room || room.status !== 'readying') break;
      const seat = seatOf(room, conn.playerId);
      if (seat === 0) break;
      if (room.aiPlayerId && aiSeatOf(room) === seat) break;   // AI 恒为已准备
      room.ready[seat] = !!msg.on;
      broadcast(room, { t: 'ready-update', ready: { 1: room.ready[1], '-1': room.ready['-1'] } });
      if (room.ready[1] && room.ready['-1']) {
        if (room.resuming) startGame(room, false, true);
        else startGame(room, room.pendingSwap);
      }
      break;
    }
    case 'quick': {
      // 快速匹配：只在同一玩法池里找 waiting 房间加入，否则自己创建
      const pool = String(msg.gameType || 'xiangqi') === 'jieqi' ? 'jieqi' : 'xiangqi';
      let found = null;
      for (const r of rooms.values()) {
        if ((r.gameType || 'xiangqi') !== pool) continue;
        if (r.status === 'waiting' && !r.resuming && r.red && r.redConn && !r.black) { found = r; break; }
      }
      if (found) {
        msg.room = found.id;
        msg.gameType = pool;
        msg.t = 'join';
        route(conn, JSON.stringify(msg));
      } else {
        msg.gameType = pool;
        msg.t = 'create';
        route(conn, JSON.stringify(msg));
      }
      break;
    }
    case 'move': {
      const room = rooms.get(conn.roomId);
      if (!room) break;
      const res = room.gameType === 'jieqi'
        ? handleMoveJ(room, conn.playerId, msg.from | 0, msg.to | 0)
        : handleMove(room, conn.playerId, msg.from | 0, msg.to | 0);
      if (res.error) conn.send(JSON.stringify({ t: 'error', error: res.error }));
      else scheduleAiMove(room);   // 人走完 → 轮到 AI 则应招（揭棋房无 AI，空转）
      break;
    }
    case 'jieqi-peek': {
      /* D 看暗子：真实身份 layout 只回请求者本人，绝不进广播；
       * 非揭棋房/非本局玩家也要回错误，别让客户端干等 */
      const room = rooms.get(conn.roomId);
      if (!room || room.gameType !== 'jieqi' || !seatOf(room, conn.playerId)) {
        conn.send(JSON.stringify({ t: 'error', error: '只能在对局内使用' }));
        break;
      }
      if (!room.jq || !room.jq.layout) {
        conn.send(JSON.stringify({ t: 'error', error: '对局尚未开始' }));
        break;
      }
      conn.send(JSON.stringify({ t: 'jieqi-peek-result', layout: Object.assign({}, room.jq.layout) }));
      break;
    }
    case 'jieqi-hint': {
      /* H 支招：暗子按占位角色组成有效棋面喂引擎（room.st.board 本身就是该棋面），
       * 结果只回请求者；引擎不可用/着法在揭棋下非法时回 error，由客户端兜底 */
      const room = rooms.get(conn.roomId);
      if (!room || room.gameType !== 'jieqi' || !seatOf(room, conn.playerId)) {
        conn.send(JSON.stringify({ t: 'error', error: '只能在对局内使用' }));
        break;
      }
      if (room.status !== 'playing' || !room.st.jq) {
        conn.send(JSON.stringify({ t: 'error', error: '对局未在进行中' }));
        break;
      }
      if (!jieqiFenEngineSafe(room.st)) {
        conn.send(JSON.stringify({ t: 'error', error: '支招暂不可用：皮卡鱼不支持当前暗子占位局面，已转本地兜底' }));
        break;
      }
      const fenNow = XQ.toFEN(room.st);
      pikafishBestMove(fenNow, 1500).then((r) => {
        if (!rooms.has(room.id) || room.status !== 'playing') return;   // 思考期间对局已暂停/结束
        let out = null;
        try {
          if (r && typeof r.bestmove === 'string' && /^[a-i][0-9][a-i][0-9]$/.test(r.bestmove) && XQ.toFEN(room.st) === fenNow) {
            const [fs, ts] = fromUCI(r.bestmove);
            const m = XQ.encode(fs, ts);
            if (XQJ.legalMovesJ(room.st).includes(m)) {
              out = { t: 'jieqi-hint-result', from: fs, to: ts, notation: XQ.moveToChinese(room.st, m), score: r.score != null ? r.score : null };
            }
          }
        } catch (e) { /* 换算失败按不可用处理 */ }
        conn.send(JSON.stringify(out || { t: 'error', error: '支招失败，请稍后重试' }));
      }).catch((e) => {
        conn.send(JSON.stringify({ t: 'error', error: '支招暂不可用：' + ((e && e.message) || '引擎不可用') }));
      });
      break;
    }
    case 'add-ai': {
      const room = rooms.get(conn.roomId);
      if (!room) break;
      if (room.gameType === 'jieqi') { conn.send(JSON.stringify({ t: 'error', error: '揭棋不能添加电脑对手' })); break; }
      if (room.resuming) { conn.send(JSON.stringify({ t: 'error', error: '暂停对局不能添加电脑' })); break; }   // 恢复局只允许原玩家，禁止 AI 占座
      if (room.status !== 'waiting') { conn.send(JSON.stringify({ t: 'error', error: '对局已开始，无法添加电脑' })); break; }
      if (seatOf(room, conn.playerId) === 0) { conn.send(JSON.stringify({ t: 'error', error: '只有房主可以添加电脑' })); break; }
      if (room.red && room.black) { conn.send(JSON.stringify({ t: 'error', error: '房间已满' })); break; }
      const ai = { id: 'ai-' + newPlayerId(), name: '皮卡鱼' };
      if (!room.red) { room.red = ai; room.redConn = null; }
      else { room.black = ai; room.blackConn = null; }
      room.aiPlayerId = ai.id;
      broadcast(room, { t: 'ai-added', name: ai.name });
      conn.send(JSON.stringify(Object.assign(roomSnapshot(room), { t: 'room', you: conn.playerId })));
      if (room.status === 'waiting' && room.red && room.black) enterReadying(room, false);
      console.log(`[房间 ${room.id}] 已添加电脑对手：${ai.name}（${aiSeatOf(room) === 1 ? '红' : '黑'}方）`);
      break;
    }
    case 'chat': {
      const room = rooms.get(conn.roomId);
      if (!room) break;
      const seat = seatOf(room, conn.playerId);
      if (seat === 0) break;
      const name = seat === 1 ? room.red.name : room.black.name;
      const text = String(msg.text || '').slice(0, 200);
      if (!text.trim()) break;
      broadcast(room, { t: 'chat', from: name, seat, text });
      break;
    }
    case 'action': {
      const room = rooms.get(conn.roomId);
      if (!room || room.status !== 'playing') break;
      const seat = seatOf(room, conn.playerId);
      if (!seat) break;
      const kind = String(msg.kind || '');
      /* 互动动作白名单 + 分类冷却：道具 5s / 喝彩 2s（催一催 4s）/ 快捷语音 3s */
      const CD = {
        water: 5000, tomato: 5000, egg: 5000, slipper: 5000, cake: 5000, flower: 5000,
        like: 2000, clap: 2000, knock: 4000,
        'say-haoqi': 3000, 'say-miao': 3000, 'say-aiya': 3000, 'say-chengrang': 3000,
      };
      const cd = CD[kind];
      if (!cd) break;
      room.actionCd = room.actionCd || {};
      const key = conn.playerId + ':' + kind;
      const now = Date.now();
      if ((room.actionCd[key] || 0) > now) break;   // 冷却中：静默丢弃，防刷屏
      room.actionCd[key] = now + cd;
      broadcast(room, {
        t: 'action', kind,
        seat,
        from: seat === 1 ? room.red.name : room.black.name,
      });
      break;
    }
    case 'pause': {
      const room = rooms.get(conn.roomId);
      if (!room || room.status !== 'playing') break;
      const seat = seatOf(room, conn.playerId);
      if (!seat) break;
      /* 游客局暂停后没处找回（「我的对局」需登录且有账号）：从源头禁止，避免存了等于丢 */
      if (!room.red || !room.black || !userStore.get(room.red.name) || !userStore.get(room.black.name)) {
        conn.send(JSON.stringify({ t: 'error', error: '双方都需注册账号才能暂停保存对局（让对方先注册）' }));
        break;
      }
      room.pauseOffer = { seat };
      broadcast(room, { t: 'pause-offer', from: seat === 1 ? room.red.name : room.black.name, seat }, conn.playerId);
      break;
    }
    case 'pause-accept': {
      const room = rooms.get(conn.roomId);
      if (!room || room.status !== 'playing' || !room.pauseOffer) break;
      const seat = seatOf(room, conn.playerId);
      if (!seat || seat === room.pauseOffer.seat) break;   // 只能对方同意，不能自己同意自己
      /* 保险：发起后若账号状态异常，仍不允许把游客局存成找不回的死档 */
      if (!room.red || !room.black || !userStore.get(room.red.name) || !userStore.get(room.black.name)) {
        room.pauseOffer = null;
        conn.send(JSON.stringify({ t: 'error', error: '双方都需注册账号才能暂停保存对局（让对方先注册）' }));
        break;
      }
      applyClockTick(room, Date.now());
      if (room.status !== 'playing') break;   // 刚才恰好超时判负：不能再存暂停档
      const saved = savePausedRoom(room);
      if (!saved) {
        // 写盘失败：不能删房，否则双方同意暂停却丢掉整局；清掉 offer 让对局继续
        room.pauseOffer = null;
        broadcast(room, { t: 'pause-failed' });
        console.log(`[房间 ${room.id}] 暂停保存失败，对局继续`);
        break;
      }
      broadcast(room, { t: 'paused', room: room.id, saved });
      for (const p of [room.red, room.black]) { if (p) playerMap.delete(p.id); }
      if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }
      rooms.delete(room.id);
      console.log(`[房间 ${room.id}] 已暂停保存`);
      break;
    }
    case 'pause-decline': {
      const room = rooms.get(conn.roomId);
      if (!room) break;
      room.pauseOffer = null;
      broadcast(room, { t: 'pause-decline' });
      break;
    }
    case 'resume-room': {
      const roomId = String(msg.room || '').toUpperCase();
      const name = String(msg.name || '');
      let room = rooms.get(roomId);
      if (!room) {
        // 从存档载入（rooms 里没有才载入：双方同时恢复时先到者建房，后到者走上面已有房间路径）
        try {
          const store = loadPausedStore();
          if (!store) { conn.send(JSON.stringify({ t: 'error', error: '存档暂时无法读取，请稍后再试' })); break; }
          const before = Object.keys(store).length;
          prunePausedStore(store);
          if (Object.keys(store).length !== before) writePausedStore(store);   // 仅在 prune 真删了东西时落盘
          const rec = store[roomId];
          if (!rec) { conn.send(JSON.stringify({ t: 'error', error: '对局不存在或已过期' })); break; }
          if (!rec.red || !rec.black || !rec.clocks ||
              !Array.isArray(rec.moves) || !Array.isArray(rec.notations)) {
            throw new Error('存档字段缺失或类型错误');
          }
          if (rec.red.name !== name && rec.black.name !== name) { conn.send(JSON.stringify({ t: 'error', error: '这局不是你俩的对局' })); break; }
          /* 关键：从标准开局逐个重放着法重建局面，保证 st.ply/hist 与 moveList 完全一致。
           * 之前只按存档 FEN 恢复（ply=0），空历史下悔棋 unmake 会把盘面抹坏。
           * 揭棋：先按 layout 重建「开局暗置位图」再重放（makeJ 会按 layout 逐步翻子），
           * 重放完的 hidden 必须与存档 hidden 完全一致，否则说明存档被改坏。 */
          const isJieqi = rec.gameType === 'jieqi';
          let st, jq = null;
          const rep = [];   // 重放时同步重建重复局面/长将记录，恢复后判定才连得上
          const eatLog = [];   // 揭棋吃子区同样按着法重建
          if (isJieqi) {
            const jr = rec.jieqi;
            if (!jr || !jr.layout || typeof jr.layout !== 'object') {
              throw new Error('揭棋存档缺少暗子信息');
            }
            const hidden0 = new Uint8Array(90);
            for (let i = 0; i < 90; i++) if ((jr.layout[i] | 0) !== 0) hidden0[i] = 1;   // 有真实身份的初始格 = 开局暗子
            st = XQJ.stateFromJieqi(XQ.START_FEN, hidden0, jr.layout);
            for (const m of rec.moves) {
              if (!Number.isInteger(m) || !XQJ.legalMovesJ(st).includes(m)) throw new Error('存档着法非法：' + m);
              const mover = st.turn;
              const to = m & 127;
              const wasDark = !!st.jq.hidden[to];
              const trueCap = wasDark ? (st.jq.layout ? st.jq.layout[to] : 0) : st.board[to];
              const rr = XQJ.makeJ(st, m);
              if (rr.cap) eatLog.push({ mover, piece: wasDark ? trueCap : rr.cap, dark: wasDark });
              rep.push({ key: XQ.toFEN(st) + '|' + st.jq.hidden.join('') + '|' + st.turn, mover, checked: XQJ.inCheckJ(st, st.turn) });
            }
            if (Array.isArray(jr.hidden) && jr.hidden.length >= 90) {
              for (let i = 0; i < 90; i++) {
                if ((jr.hidden[i] ? 1 : 0) !== st.jq.hidden[i]) throw new Error('存档暗子位图不一致');
              }
            }
            jq = { layout: st.jq.layout, hidden: st.jq.hidden };   // hidden 与 st.jq.hidden 共享引用
          } else {
            st = XQ.stateFromFEN(XQ.START_FEN);
            for (const m of rec.moves) {
              if (!Number.isInteger(m) || !XQ.legalMoves(st).includes(m)) throw new Error('存档着法非法：' + m);
              const mover = st.turn;
              XQ.make(st, m);
              rep.push({ key: XQ.toFEN(st) + '|' + st.turn, mover, checked: XQ.inCheck(st, st.turn) });
            }
          }
          room = {
            id: roomId, createdAt: Date.now(), status: 'waiting',
            gameType: isJieqi ? 'jieqi' : 'xiangqi',
            red: null, black: null, redConn: null, blackConn: null,
            st, jq, moveList: rec.moves.slice(), notationList: rec.notations.slice(), rep, eatLog,
            lastMove: null, result: null, drawOffer: null, undoOffer: null,
            clockRed: rec.clocks.red, clockBlack: rec.clocks.black, turnStart: 0,
            aiPlayerId: null, aiTimer: null, ready: { 1: false, '-1': false }, pendingSwap: false,
            resuming: true, resumeRedName: rec.red.name, resumeBlackName: rec.black.name,
          };
          if (rec.moves.length) {
            const m = rec.moves[rec.moves.length - 1];
            room.lastMove = { from: XQ.mFrom(m), to: XQ.mTo(m) };
          }
          rooms.set(roomId, room);
        } catch (e) {
          // 手改/损坏的存档不能让整个服务崩掉
          console.error(`[存档] 恢复房间 ${roomId} 失败:`, e.message);
          conn.send(JSON.stringify({ t: 'error', error: '对局存档损坏，无法恢复' }));
          break;
        }
      }
      if (!room.resuming) { conn.send(JSON.stringify({ t: 'error', error: '房间不是暂停对局' })); break; }
      // 座位按存档里的红/黑昵称固定：谁先恢复都不影响颜色（红名→红位，黑名→黑位，其他人拒绝）
      const seat = room.resumeRedName === name ? 1 : room.resumeBlackName === name ? -1 : 0;
      if (!seat) { conn.send(JSON.stringify({ t: 'error', error: '这局不是你俩的对局' })); break; }
      let myPlayer = seat === 1 ? room.red : room.black;
      if (myPlayer) {
        // 已入座（刷新/重连）：沿用原 player id，只换连接
        if (seat === 1) room.redConn = conn; else room.blackConn = conn;
      } else {
        const idErr = identityError(msg);
        if (idErr) { conn.send(JSON.stringify({ t: 'error', error: idErr })); break; }
        myPlayer = { id: newPlayerId(), name, avatar: pickAvatar((userStore.get(name) || {}).avatar) };
        if (seat === 1) { room.red = myPlayer; room.redConn = conn; }
        else { room.black = myPlayer; room.blackConn = conn; }
      }
      conn.playerId = myPlayer.id;
      conn.roomId = room.id;
      playerMap.set(myPlayer.id, { room: room.id, seat });
      conn.send(JSON.stringify(Object.assign(roomSnapshot(room), { t: 'resumed', you: myPlayer.id })));
      if (room.red && room.black && room.redConn && room.blackConn) {
        enterReadying(room, false);
      }
      console.log(`[房间 ${room.id}] ${name} 恢复进入`);
      break;
    }
    case 'resign': {
      const room = rooms.get(conn.roomId);
      if (!room || room.status !== 'playing') break;
      /* 揭棋规则：认输/求和须开局 7 回合（14 步）后，防开局秒退刷分 */
      if (room.gameType === 'jieqi' && room.moveList.length < 14) {
        conn.send(JSON.stringify({ t: 'error', error: '揭棋开局 7 回合后才能认输或求和' }));
        break;
      }
      const seat = seatOf(room, conn.playerId);
      if (seat === 0) break;
      endGame(room, -seat, 'resign');
      break;
    }
    case 'draw': {
      const room = rooms.get(conn.roomId);
      if (!room || room.status !== 'playing') break;
      if (room.gameType === 'jieqi' && room.moveList.length < 14) {
        conn.send(JSON.stringify({ t: 'error', error: '揭棋开局 7 回合后才能认输或求和' }));
        break;
      }
      const seat = seatOf(room, conn.playerId);
      if (seat === 0) break;
      const aiOpp = aiInRoom(room) && aiSeatOf(room) === -seat;
      if (msg.accept === undefined) {
        if (room.drawOffer && room.drawOffer !== conn.playerId) {
          endGame(room, 0, 'agreement');
        } else if (!room.drawOffer) {
          if (aiOpp) {   // AI 拒绝求和
            room.drawOffer = null;
            broadcast(room, { t: 'draw-decline' });
          } else {
            room.drawOffer = conn.playerId;
            broadcast(room, { t: 'draw-offer', from: conn.playerId });
          }
        }
      } else if (msg.accept) {
        if (room.drawOffer && room.drawOffer !== conn.playerId) endGame(room, 0, 'agreement');
      } else {
        room.drawOffer = null;
        broadcast(room, { t: 'draw-decline' });
      }
      break;
    }
    case 'undo': {
      const room = rooms.get(conn.roomId);
      if (!room) break;
      if (room.gameType === 'jieqi') {   // 揭棋不能悔棋（翻子信息不可回滚）
        conn.send(JSON.stringify({ t: 'error', error: '揭棋不能悔棋' }));
        break;
      }
      if (msg.accept === undefined || msg.accept === true) {
        // offer 或 accept
        const seat = seatOf(room, conn.playerId);
        if (seat === 0) break;
        const aiOpp = aiInRoom(room) && aiSeatOf(room) === -seat;
        if (room.undoOffer && room.undoOffer !== conn.playerId) {
          performUndo(room);
        } else if (!room.undoOffer) {
          if (aiOpp && room.moveList.length) {   // AI 自动同意悔棋
            performUndo(room);
            scheduleAiMove(room);
          } else if (!room.undoOffer) {
            room.undoOffer = conn.playerId;
            broadcast(room, { t: 'undo-offer', from: conn.playerId });
          }
        }
      } else {
        room.undoOffer = null;
        broadcast(room, { t: 'undo-decline' });
      }
      break;
    }
    case 'rematch': {
      const room = rooms.get(conn.roomId);
      if (!room || room.status !== 'over') break;
      const seat = seatOf(room, conn.playerId);
      if (seat === 0) break;
      if (aiInRoom(room)) {   // 与电脑重开：立即换先手重开
        startGame(room, true);
        break;
      }
      if (room.rematch) {
        if (room.rematch !== conn.playerId) {
          // 双方都同意：换先手，进入准备阶段
          enterReadying(room, true);
          room.rematch = null;
        }
        // 同一玩家重复点击忽略
      } else {
        room.rematch = conn.playerId;
        broadcast(room, { t: 'rematch-offer', from: conn.playerId });
      }
      break;
    }
    case 'leave': {
      cleanupConn(conn);
      break;
    }
  }
}

function cleanupConn(conn) {
  const room = conn.roomId ? rooms.get(conn.roomId) : null;
  if (room) {
    if (conn.playerId === (room.red && room.red.id)) room.redConn = null;
    if (conn.playerId === (room.black && room.black.id)) room.blackConn = null;
    if (room.aiPlayerId && room.status === 'playing' && seatOf(room, conn.playerId) !== 0) {
      endGame(room, -seatOf(room, conn.playerId), 'resign');   // 离开即认输，AI 获胜
      return;
    }
    broadcast(room, { t: 'peer-offline' });
    if (room.status === 'playing') {
      room.disconnectAt = Date.now();
      // 宽限期后判负在 tick 里处理
    }
  }
  conn.playerId = null;
  conn.roomId = null;
}

/* ---------- WebSocket 升级 ---------- */
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + wsAccept(key) + '\r\n\r\n'
  );
  socket.setNoDelay(true);
  const conn = new WSConn(socket);
  conn.onmessage = raw => route(conn, raw);
  conn.onclose = () => cleanupConn(conn);
});

/* ---------- 定时器：棋钟 / 房间清理 ---------- */
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    applyClockTick(room, now);
    if (room.status === 'playing' && room.disconnectAt) {
      const away = room.redConn === null || room.blackConn === null;
      if (away && now - room.disconnectAt > DISCONNECT_GRACE) {
        const redGone = !room.redConn, blackGone = !room.blackConn;
        if (redGone && blackGone) endGame(room, 0, 'abandon');
        else if (redGone) endGame(room, -1, 'abandon');
        else if (blackGone) endGame(room, 1, 'abandon');
        room.disconnectAt = null;
      } else if (!away) room.disconnectAt = null;
    }
    if (now - room.createdAt > ROOM_TTL && (!room.redConn && !room.blackConn)) rooms.delete(room.id);
  }
  // 每 10 秒广播一次剩余时间
}, 1000).unref();

setInterval(() => {
  for (const room of rooms.values()) {
    if (room.status === 'playing') {
      broadcast(room, { t: 'clock', clocks: { red: room.clockRed - ((room.st.turn === 1) ? (Date.now() - room.turnStart) : 0), black: room.clockBlack - ((room.st.turn === -1) ? (Date.now() - room.turnStart) : 0) } });
    }
  }
}, 10000).unref();

/* ---------- 启动 ---------- */
function lanIPs() {
  const res = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const it of ifs[name]) {
      if (it.family === 'IPv4' && !it.internal) res.push(it.address);
    }
  }
  return res;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('════════════════════════════════════════');
  console.log('  象棋对战 · 局域网服务器已启动');
  console.log(`  本机：  http://localhost:${PORT}`);
  for (const ip of lanIPs()) console.log(`  局域网：http://${ip}:${PORT}  ← 同事在浏览器打开即可`);
  console.log('════════════════════════════════════════');
  startPikafish();   // 预热：随服务器启动加载 NNUE 权重（失败也不影响其他功能）
});

process.on('exit', () => { if (pf.eng) pf.eng.stop(); });

module.exports = { server, rooms, route, createRoom, startGame, handleMove, handleMoveJ };

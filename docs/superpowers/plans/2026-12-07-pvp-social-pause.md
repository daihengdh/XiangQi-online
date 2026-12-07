# 联机互动 & 暂停续局 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 联机对局加入左侧聊天+emoji、棋盘上下头像条、泼水/番茄/鸡蛋互动动画、暂停保存续局（7 天），并通过 5 档分辨率验收。

**Architecture:** 沿用现有零依赖架构：消息全部走现有 WebSocket（`t` 字段路由，server.js `route()`），暂停存档落 `rooms-store.json`（原子写），头像存 `users` 表新增 `avatar` 列。前端复用现有 `chat-panel`/`player-card`/`confirm-bar`/`FX` 特效层，新增独立渲染在 `effects.js` 内。

**Tech Stack:** 原生 JS（无框架/无 npm）、node:http + node:sqlite、Canvas 动画、SQLite/JSON 文件存储。

**Spec:** `docs/superpowers/specs/2026-12-07-pvp-social-pause-design.md`

## Global Constraints

- 零 npm 依赖，不引入外部图片/字体资源（emoji 用系统字体）
- 所有新增 WS 消息必须带 `t` 字段，在 server.js `route()` 的 switch 中处理
- 静态文件在 `public/`，服务端改动必须重启 node 生效
- 文案全中文；桌面优先，但仍需通过 5 档分辨率验收（1920/1366/1280/1024/390）
- `users` 表迁移必须兼容老库（ALTER TABLE 包 try/catch）；avatar 为空的用户渲染兜底 `🧑`
- 暂停存档 7 天过期；房间码仅原两位玩家可恢复
- 提交信息用中文，沿用仓库现有风格

## Review Focus

1. **暂停按钮/聊天/表情在窄屏可点**：390×844 下所有新按钮必须真实可点（不能像此前"返回大厅被裁到不可点"）
2. **第三方闯入暂停局**：非存档中的两位昵称，输房间码或调接口都必须被拒绝
3. **恢复局的状态锁**：双方未到齐/未点继续前，不能走子也不能扣时；到齐继续后计时从存档值起算
4. **rooms-store.json 原子性**：写一半崩溃/并发保存不产生半截文件，读失败不丢内存对局
5. **消息注入与刷屏**：聊天/emoji/动作文本必须 escapeHtml；动作 5 秒冷却由服务端强制（前端只是显示）
6. **老用户/断线**：avatar 空兜底 🧑；重连后头像、暂停按钮、聊天栏状态正确

---

### Task 1: users 表加 avatar 字段 + 注册/登录头像选择

**Files:**
- Modify: `server.js`（userStore 三处 create/get + sqlite 迁移列 + /api/register + /api/login）
- Modify: `public/index.html`（`#dialog-user` 内加头像选择行，约 370 行附近）
- Modify: `public/js/app.js`（G.avatar、openUserDialog、userSuccess、user-register fetch）
- Modify: `public/css/style.css`（头像选择器样式）

**Interfaces:**
- Produces: `/api/register`、`/api/login` 响应新增 `avatar`（string，emoji）；`userStore.get(name)` 返回对象含 `avatar`；前端 `G.avatar`、`localStorage['xq-avatar']`

- [ ] **Step 1: 服务端 sqlite 迁移加列**

`server.js` 中现有迁移循环处（`for (const col of ['pw_hash TEXT', 'pw_salt TEXT'])`）改为：

```js
for (const col of ['pw_hash TEXT', 'pw_salt TEXT', 'avatar TEXT']) {   // 老库平滑迁移
  try { db.exec('ALTER TABLE users ADD COLUMN ' + col); } catch (e) {}
}
```

`get(name)` 改为 `SELECT name, token, pw_hash, pw_salt, avatar FROM users WHERE name = ?`。

- [ ] **Step 2: userStore 的 create/touch 支持 avatar（sqlite 与 json 两分支）**

```js
// sqlite 分支
create(name, token, pwHash, pwSalt, avatar) {
  db.prepare('INSERT INTO users (name, token, created_at, last_login, pw_hash, pw_salt, avatar) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(name, token, Date.now(), Date.now(), pwHash || null, pwSalt || null, avatar || '🧑');
},
// json 分支
create(name, token, pwHash, pwSalt, avatar) {
  data[name] = { created: Date.now(), last: Date.now(), token, pwHash: pwHash || '', pwSalt: pwSalt || '', avatar: avatar || '🧑' };
  try { fs.writeFileSync(uf, JSON.stringify(data, null, 1)); } catch (e2) {}
},
```

- [ ] **Step 3: 注册/登录接口接收并返回 avatar**

`server.js` 顶部加白名单：

```js
const AVATARS = ['😎', '🐯', '🦊', '🐼', '🐸', '🐵', '🦁', '🐰'];
const pickAvatar = (a) => AVATARS.includes(String(a || '')) ? String(a) : '🧑';
```

`/api/register`：解析 body 时加 `avatar = pickAvatar(j.avatar)`；`userStore.create(name, token, pw.hash, pw.salt, avatar)`；响应改 `res.end(JSON.stringify({ ok: true, name, token, isNew: true, avatar }))`。
`/api/login`：响应改 `res.end(JSON.stringify({ ok: true, name, token, avatar: u.avatar || '🧑' }))`。

- [ ] **Step 4: 弹窗加头像选择**

`public/index.html` 的 `#dialog-user` 内、密码行之后加：

```html
<div class="row">
  <label>头像</label>
  <div class="avatar-pick" id="avatar-pick"></div>
</div>
```

`public/css/style.css` 加：

```css
.avatar-pick { display: flex; gap: 6px; flex-wrap: wrap; flex: 1; }
.avatar-pick button {
  font-size: 24px; width: 40px; height: 40px; border-radius: 50%; cursor: pointer;
  background: #fbf5e3; border: 2px solid #d8c391; line-height: 1;
}
.avatar-pick button.sel { border-color: var(--red); background: #ffe9c0; }
```

- [ ] **Step 5: 前端接头像状态**

`public/js/app.js`：

1) G 初始化处加 `avatar: localStorage.getItem('xq-avatar') || '',`
2) `openUserDialog()` 里渲染选择器：

```js
const AVS = ['😎', '🐯', '🦊', '🐼', '🐸', '🐵', '🦁', '🐰'];
const pick = $('avatar-pick');
pick.innerHTML = '';
AVS.forEach(a => {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = a;
  if (a === (G.avatar || '🧑')) b.classList.add('sel');
  b.onclick = () => { pick.querySelectorAll('button').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); };
  pick.appendChild(b);
});
```

3) 找到 `userSuccess(j, msg)`（登录/注册成功回调），在其中加：

```js
G.avatar = j.avatar || '🧑';
localStorage.setItem('xq-avatar', G.avatar);
```

4) `user-register` 的 fetch body 改为：`JSON.stringify({ name: ..., password: ..., avatar: ($('avatar-pick .sel') || {}).textContent || '🧑' })`
5) `restoreLogin()` 已恢复登录态处加 `G.avatar = localStorage.getItem('xq-avatar') || '🧑';`

- [ ] **Step 6: 验证**

```bash
node --check server.js && node server.js 8082 &
curl -s -X POST http://localhost:8082/api/register -H 'Content-Type: application/json' -d '{"name":"头像测试","avatar":"🐯"}'
# 期望返回 ok:true 且 "avatar":"🐯"
node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('users.db');console.log(d.prepare('SELECT name,avatar FROM users WHERE name=?').get('头像测试'))"
```

浏览器（ego）：注册时点选 🦊 → 注册 → 刷新页面 → 重新登录 → 头像仍是 🦊。通过后 `git add -A && git commit -m "用户头像：users 表加 avatar 列，注册/登录支持 emoji 头像"`。

---

### Task 2: 玩家卡移到棋盘上下 + 快照携带头像

**Files:**
- Modify: `public/index.html`（`#scene-game`：board-wrap 外包一层 `#board-col`，`#opp-card`/`#me-card` 移入）
- Modify: `public/css/style.css`（`#board-col`、棋盘上下玩家条样式）
- Modify: `server.js`（roomSnapshot 的 red/black 加 avatar；create/join 建 player 时带 avatar；start 广播带头像）
- Modify: `public/js/app.js`（G.myAvatar/G.oppAvatar；setPlayerCards；syncFromSnapshot；net.on('start')）
- Test: ego 浏览器双人实测

**Interfaces:**
- Consumes: Task 1 的 `userStore.get(name).avatar`
- Produces: WS 快照 `red.avatar` / `black.avatar`（string）；`t:'start'` 消息新增 `redAvatar`/`blackAvatar`；前端 `G.myAvatar`/`G.oppAvatar`

- [ ] **Step 1: index.html 布局**

把 `#opp-card` 整块移到 `#board-wrap` 之前、`#me-card` 整块移到 `#board-wrap` 之后，外层包：

```html
<div id="scene-game" ...>
  <div id="board-col">
    <div class="panel player-card" id="opp-card"> ...原内容... </div>
    <div id="board-wrap"> ...原内容... </div>
    <div class="panel player-card red" id="me-card"> ...原内容... </div>
  </div>
  <div class="side"> ...（删除其中的 opp-card/me-card）... </div>
</div>
```

- [ ] **Step 2: CSS**

```css
#board-col { display: flex; flex-direction: column; align-items: center; gap: 8px; flex-shrink: 0; }
#board-col .player-card { width: 608px; max-width: 92vw; }
#board-col .player-card .avatar { width: 44px; height: 44px; font-size: 26px; }
```

（`.player-card` 原有 avatar/info/clock 样式继续生效；轨道布局在窄屏由既有 `#scene-game { flex-direction: column }` 兜底）

- [ ] **Step 3: 服务端快照带头像**

`server.js`：
1) `roomSnapshot` 的 red/black 改为：

```js
red: { id: room.red ? room.red.id : null, name: room.red ? room.red.name : null, avatar: room.red ? (room.red.avatar || '🧑') : null, online: !!room.redConn },
black: { id: room.black ? room.black.id : null, name: room.black ? room.black.name : null, avatar: room.black ? (room.black.avatar || '🧑') : null, online: !!room.blackConn },
```

2) `case 'create'` 与 `case 'join'` 里建 player 的地方，name 确定后加：

```js
const avatar = pickAvatar((userStore.get(name) || {}).avatar);
const player = { id: newPlayerId(), name, avatar };
```

3) `startGame` 广播加：`redAvatar: room.red.avatar || '🧑', blackAvatar: room.black.avatar || '🧑'`

- [ ] **Step 4: 前端渲染**

1) `setPlayerCards()` 改：

```js
function setPlayerCards() {
  const myRed = G.mySeat === 1;
  $('me-card').className = 'panel player-card ' + (myRed ? 'red' : 'black');
  $('opp-card').className = 'panel player-card ' + (myRed ? 'black' : 'red');
  const pvp = G.mode === 'pvp';
  $('me-avatar').textContent = pvp ? (G.myAvatar || '🧑') : (myRed ? '帅' : '将');
  $('opp-avatar').textContent = pvp ? (G.oppAvatar || '🧑') : (myRed ? '将' : '帅');
}
```

2) `syncFromSnapshot(msg)` 里座位判断后加：

```js
const myRed2 = G.mySeat === 1;
G.myAvatar = (myRed2 ? (msg.red && msg.red.avatar) : (msg.black && msg.black.avatar)) || G.myAvatar || '🧑';
G.oppAvatar = (myRed2 ? (msg.black && msg.black.avatar) : (msg.red && msg.red.avatar)) || '🧑';
```

3) `net.on('start')` 里加：

```js
G.myAvatar = (G.mySeat === 1 ? m.redAvatar : m.blackAvatar) || G.myAvatar || '🧑';
G.oppAvatar = (G.mySeat === 1 ? m.blackAvatar : m.redAvatar) || '🧑';
setPlayerCards();
```

- [ ] **Step 5: 验证（ego 双人）**

重启 node；两个页面分别用带不同头像的账号联机开一局；检查：棋盘上方显示对方 emoji+昵称+计时、下方显示自己；断线重连（刷新）后头像仍正确；人机模式仍是 将/帅 字。通过后提交：`git commit -m "玩家卡移到棋盘上下并显示 emoji 头像"`。

---

### Task 3: 聊天栏挪到对局左侧

**Files:**
- Modify: `public/index.html`（`#chat-panel` 从 `.side` 移到 `#board-col` 之前的新列）
- Modify: `public/css/style.css`（三栏布局 + 窄屏顺序）
- Test: ego 浏览器截图（1280/390）

**Interfaces:**
- Produces: `#chat-col` 容器与 `#chat-panel` 全高布局；`.side` 不再包含聊天

- [ ] **Step 1: index.html 移动**

在 `#board-col` 之前插入：

```html
<div class="chat-col" id="chat-col">
  <div class="panel" id="chat-panel" style="display:none">
    <div class="panel-title">畅聊</div>
    <div id="chat-log"></div>
    <div class="emoji-bar" id="emoji-bar"></div>
    <div class="chat-box">
      <input id="chat-input" maxlength="100" placeholder="说点什么…">
      <button id="chat-send">发送</button>
    </div>
    <div class="action-bar" id="action-bar">
      <button data-act="water">💦 泼水</button>
      <button data-act="tomato">🍅 番茄</button>
      <button data-act="egg">🥚 鸡蛋</button>
    </div>
  </div>
</div>
```

（`#chat-panel` 原块从 `.side` 删除；`display:none` 逻辑沿用 `startPvp` 里 `style.display=''`，其它模式置 none 的行为保持）

- [ ] **Step 2: CSS**

```css
#scene-game { align-items: flex-start; }
.chat-col { width: 268px; flex: 0 0 268px; align-self: stretch; display: flex; }
.chat-col #chat-panel { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.chat-col #chat-log { flex: 1; min-height: 120px; max-height: none; overflow-y: auto; }
@media (max-width: 900px) {
  #scene-game { flex-direction: column; }
  #board-col { order: 1; }
  .chat-col { order: 2; width: 100%; flex: auto; }
  .side { order: 3; }
}
```

（若 `#chat-log` 现有样式带固定 max-height，在这里覆盖）

- [ ] **Step 3: 验证**

重启后 ego：联机开房，确认聊天栏在棋盘左侧且可用（发一条消息，对方收到）；390×844 下聊天在棋盘下方且输入框可点。通过后提交：`git commit -m "联机聊天栏移至对局左侧，窄屏移棋盘下方"`。

---

### Task 4: emoji 表情条 + 对方大气泡

**Files:**
- Modify: `public/js/app.js`（emoji-bar 渲染与发送；net.on('chat') 判定；`FX.emojiBubble` 调用）
- Modify: `public/js/effects.js`（emojiBubble）
- Modify: `public/css/style.css`（`.emoji-bar`、`.fx-emoji`）
- Modify: `public/index.html`（无，DOM 已在 Task 3 留好 `#emoji-bar`）

**Interfaces:**
- Consumes: 现有 `t:'chat'` 广播（`net.on('chat', m => chatAdd(...))`）
- Produces: `FX.emojiBubble(ch)`（2 秒自动清理）

- [ ] **Step 1: emoji 条渲染与发送（app.js，`bindPvpUI` 内）**

```js
const EMOJIS = ['😂', '👍', '😅', '🤡', '😭', '💪', '🎉', '🍵'];
(function bindEmojiBar() {
  const bar = $('emoji-bar');
  EMOJIS.forEach(em => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = em; b.title = '发送表情';
    b.onclick = () => {
      if (G.mode !== 'pvp' || !G.net || !G.net.connected) return;
      SFX.S.click();
      G.net.chat(em);
      chatAdd(G.myName || '我', em, G.mySeat);
    };
    bar.appendChild(b);
  });
})();
```

- [ ] **Step 2: 收到表情弹气泡**

现有 `net.on('chat', (m) => chatAdd(m.from, m.text, m.seat));` 改为：

```js
net.on('chat', (m) => {
  chatAdd(m.from, m.text, m.seat);
  const t = String(m.text || '');
  if ([...t].length <= 2 && /\p{Extended_Pictographic}/u.test(t)) {
    FX.emojiBubble(t);
  }
});
```

- [ ] **Step 3: effects.js 加 emojiBubble**

```js
/* 收到 emoji 时在棋盘边弹出大气泡 */
function emojiBubble(ch) {
  const l = layer();
  if (!l) return;
  const div = document.createElement('div');
  div.className = 'fx-emoji';
  div.textContent = ch;
  l.appendChild(div);
  setTimeout(() => div.remove(), 2000);
}
```

并加入导出对象：`root.FX = { clear, banner, slash, ripple, mate, result, emojiBubble, ... }`（沿用现有导出行，追加 `emojiBubble`）。

- [ ] **Step 4: CSS**

```css
.emoji-bar { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0; }
.emoji-bar button {
  font-size: 20px; width: 34px; height: 34px; border-radius: 8px; cursor: pointer;
  background: #fbf5e3; border: 1px solid #d8c391; line-height: 1;
}
.emoji-bar button:hover { background: #ffefc0; }
.fx-emoji {
  font-size: 96px; line-height: 1;
  animation: fx-emoji-pop 2s ease-out forwards;
  filter: drop-shadow(0 8px 18px rgba(0,0,0,.55));
}
@keyframes fx-emoji-pop {
  0% { transform: scale(.3) translateY(40px); opacity: 0; }
  25% { transform: scale(1.15) translateY(0); opacity: 1; }
  70% { transform: scale(1) translateY(-10px); opacity: 1; }
  100% { transform: scale(.9) translateY(-50px); opacity: 0; }
}
```

- [ ] **Step 5: 验证（ego 双人）**

A 点 😂 → B 屏幕出现大气泡且聊天栏可见 😂；B 回 👍 → A 同样看到。通过后提交：`git commit -m "联机 emoji 表情条：收发气泡动画"`。

---

### Task 5: 泼水/番茄/鸡蛋 动作 + 服务端转发 + Canvas 动画

**Files:**
- Modify: `public/js/net.js`（`action(kind)` 方法）
- Modify: `server.js`（`case 'action'` 转发 + 5 秒冷却）
- Modify: `public/js/app.js`（动作按钮绑定、冷却 UI、`net.on('action')`）
- Modify: `public/js/effects.js`（`FX.action(kind, fromSeat)` Canvas 动画）
- Modify: `public/css/style.css`（`.action-bar`、冷却态）

**Interfaces:**
- Consumes: 现有 WS `route()`；`FX` 导出对象
- Produces: WS 消息 `t:'action' {kind:'water'|'tomato'|'egg', seat, from}`（服务端发对方+发送者本人）；`FX.action(kind, seat)`

- [ ] **Step 1: net.js 加方法**

```js
action(kind) { this.send({ t: 'action', kind }); }
```

- [ ] **Step 2: server.js `case 'action'`（放在 `case 'chat'` 之后）**

```js
case 'action': {
  const room = rooms.get(conn.roomId);
  if (!room || room.status !== 'playing') break;
  const seat = seatOf(room, conn.playerId);
  if (!seat) break;
  const kind = String(msg.kind || '');
  if (kind !== 'water' && kind !== 'tomato' && kind !== 'egg') break;
  room.actionCd = room.actionCd || {};
  const key = conn.playerId + ':' + kind;
  const now = Date.now();
  if ((room.actionCd[key] || 0) > now) break;   // 5 秒冷却（服务端强制）
  room.actionCd[key] = now + 5000;
  broadcast(room, {
    t: 'action', kind,
    seat,
    from: seat === 1 ? room.red.name : room.black.name,
  });
  break;
}
```

- [ ] **Step 3: app.js 按钮与冷却**

```js
(function bindActionBar() {
  const cd = {};
  document.querySelectorAll('#action-bar button').forEach(btn => {
    btn.onclick = () => {
      const kind = btn.dataset.act;
      if (G.mode !== 'pvp' || !G.net || !G.net.connected) return;
      if (cd[kind] && cd[kind] > Date.now()) return;
      SFX.S.click();
      G.net.action(kind);
      cd[kind] = Date.now() + 5000;
      btn.disabled = true;
      const old = btn.textContent;
      const iv = setInterval(() => {
        const left = Math.ceil((cd[kind] - Date.now()) / 1000);
        if (left <= 0) { clearInterval(iv); btn.disabled = false; btn.textContent = old; }
        else btn.textContent = old.replace(/^\S+\s/, '') + ' ' + left + 's';
      }, 200);
    };
  });
})();
```

`net.on('action', (m) => FX.action(m.kind, m.seat));` 加入 `bindNetEvents`。

- [ ] **Step 4: effects.js `FX.action`（Canvas 粒子动画）**

```js
/* 互动动作：泼水 / 番茄 / 鸡蛋（1.6s，canvas 粒子，不碰棋盘） */
function action(kind, seat) {
  const l = layer();
  if (!l) return;
  const cv = document.createElement('canvas');
  cv.width = window.innerWidth; cv.height = window.innerHeight;
  cv.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  l.appendChild(cv);
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  // 对方头像大致在顶部居中（棋盘上方玩家条）
  const tx = W / 2, ty = 120;
  const parts = [];
  const N = 90;
  for (let i = 0; i < N; i++) {
    const a = (Math.random() - 0.5) * Math.PI;
    const sp = 6 + Math.random() * 9;
    parts.push({
      x: tx + (Math.random() - 0.5) * 80,
      y: ty + (Math.random() - 0.5) * 40,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 3,
      r: 2 + Math.random() * 5, life: 1,
    });
  }
  const color = kind === 'water' ? '#4fc3f7' : kind === 'tomato' ? '#e53935' : '#fdd835';
  const t0 = performance.now();
  (function frame(now) {
    const el = (now - t0) / 1000;
    if (el > 1.6) { cv.remove(); return; }
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.35; p.life -= 0.012;
      if (p.life <= 0) continue;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    // 砸中时的目标圈提示
    if (el < 0.5) {
      ctx.globalAlpha = 0.5 * (1 - el * 2);
      ctx.strokeStyle = color; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(tx, ty, 34 + el * 90, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  })(t0);
}
```

导出对象追加 `action`。

- [ ] **Step 5: CSS**

```css
.action-bar { display: flex; gap: 6px; margin-top: 8px; }
.action-bar button {
  flex: 1; font-size: 13.5px; padding: 7px 0; border-radius: 8px; cursor: pointer;
  background: linear-gradient(180deg, #6b4a26, #4a3115); color: #f5e7c5; border: 1px solid #9a7038;
}
.action-bar button:disabled { opacity: .5; cursor: default; }
```

- [ ] **Step 6: 验证（ego 双人）**

A 点「💦 泼水」→ A/B 双方屏幕都出现水花动画（服务端广播给双方）；A 立刻再点 → 按钮进入倒计时（5s 后恢复）；直接向 WS 连发 3 次 action（用 evaluate）→ 服务端只广播一次。通过后提交：`git commit -m "联机互动动作：泼水/番茄/鸡蛋动画与服务端冷却"`。

---

### Task 6: 服务端暂停保存 / 恢复（rooms-store.json）

**Files:**
- Modify: `server.js`（存档读写、`pause`/`pause-accept`/`pause-decline`/`resume-room` 消息、`startGame` 支持恢复、HTTP `GET /api/my-games`）

**Interfaces:**
- Consumes: 现有 `room` 对象字段（`st/moveList/notationList/clockRed/clockBlack/red/black`）
- Produces: `rooms-store.json` 存档；WS 消息 `t:'pause-offer' {from}` / `t:'pause-decline'` / `t:'paused' {room}` / `t:'resumed'`（room 快照形态，status='readying'）；HTTP `GET /api/my-games?name=` → `{ok:true, games:[{room, redName, blackName, redAvatar, blackAvatar, moveCount, savedAt, remainMs}]}`

- [ ] **Step 1: 存档工具（server.js，rooms Map 定义之后）**

```js
/* ---------- 暂停对局存档（rooms-store.json，原子写，7 天过期） ---------- */
const STORE_FILE = path.join(__dirname, 'rooms-store.json');
const PAUSE_TTL = 7 * 24 * 3600 * 1000;

function loadPausedStore() {
  try { return JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) || {}; }
  catch (e) { return {}; }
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
  const store = prunePausedStore(loadPausedStore());
  store[room.id] = {
    room: room.id,
    fen: XQ.toFEN(room.st),
    moves: room.moveList.slice(),
    notations: room.notationList.slice(),
    clocks: { red: room.clockRed, black: room.clockBlack },
    red: { name: room.red.name, avatar: room.red.avatar || '🧑' },
    black: { name: room.black.name, avatar: room.black.avatar || '🧑' },
    savedAt: Date.now(),
  };
  return writePausedStore(store);
}
```

同时 `fs` 已在文件顶部 require（现有代码已用）。

- [ ] **Step 2: `startGame` 支持恢复**

签名改 `function startGame(room, swapSides, resume)`；函数开头加：

```js
if (resume) {
  room.status = 'playing';
  room.result = null; room.drawOffer = null; room.undoOffer = null;
  room.ready = { 1: false, '-1': false };
  room.turnStart = Date.now();
  broadcast(room, {
    t: 'start', fen: XQ.toFEN(room.st), red: room.red.name, black: room.black.name,
    redId: room.red.id, blackId: room.black.id,
    redAvatar: room.red.avatar || '🧑', blackAvatar: room.black.avatar || '🧑',
    clocks: { red: room.clockRed, black: room.clockBlack },
    notations: room.notationList, lastMove: room.lastMove,
  });
  return;
}
```

（其余原逻辑不动；`case 'ready'` 调用处保持 `startGame(room, room.pendingSwap)`，恢复局在 `enterReadying` 前设置 `room.resuming = true`，`ready` 都齐时调用 `startGame(room, false, true)`——见 Step 3 的 `ready` 分支改动）

`case 'ready'` 里 `if (room.ready[1] && room.ready['-1']) startGame(room, room.pendingSwap);` 改为：

```js
if (room.ready[1] && room.ready['-1']) {
  if (room.resuming) startGame(room, false, true);
  else startGame(room, room.pendingSwap);
}
```

- [ ] **Step 3: 暂停/恢复消息（`route()` 新增 case）**

```js
case 'pause': {
  const room = rooms.get(conn.roomId);
  if (!room || room.status !== 'playing') break;
  const seat = seatOf(room, conn.playerId);
  if (!seat) break;
  room.pauseOffer = { seat };
  broadcast(room, { t: 'pause-offer', from: seat === 1 ? room.red.name : room.black.name, seat }, conn.playerId);
  break;
}
case 'pause-accept': {
  const room = rooms.get(conn.roomId);
  if (!room || room.status !== 'playing' || !room.pauseOffer) break;
  if (seatOf(room, conn.playerId) === room.pauseOffer.seat) break;   // 不能自己同意自己
  applyClockTick(room, Date.now());
  const saved = savePausedRoom(room);
  broadcast(room, { t: 'paused', room: room.id, saved });
  for (const p of [room.red, room.black]) { if (p) playerMap.delete(p.id); }
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }
  rooms.delete(room.id);
  console.log(`[房间 ${room.id}] 已暂停保存${saved ? '' : '（写盘失败）'}`);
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
    // 从存档载入
    const store = prunePausedStore(loadPausedStore());
    writePausedStore(store);
    const rec = store[roomId];
    if (!rec) { conn.send(JSON.stringify({ t: 'error', error: '对局不存在或已过期' })); break; }
    let seat = 0;
    if (rec.red.name === name) seat = 1;
    else if (rec.black.name === name) seat = -1;
    if (!seat) { conn.send(JSON.stringify({ t: 'error', error: '这局不是你俩的对局' })); break; }
    room = {
      id: roomId, createdAt: Date.now(), status: 'waiting',
      red: null, black: null, redConn: null, blackConn: null,
      st: XQ.stateFromFEN(rec.fen), moveList: rec.moves.slice(), notationList: rec.notations.slice(),
      lastMove: null, result: null, drawOffer: null, undoOffer: null,
      clockRed: rec.clocks.red, clockBlack: rec.clocks.black, turnStart: 0,
      aiPlayerId: null, aiTimer: null, ready: { 1: false, '-1': false }, pendingSwap: false,
      resuming: true,
    };
    if (rec.moves.length) {
      const m = rec.moves[rec.moves.length - 1];
      room.lastMove = { from: XQ.mFrom(m), to: XQ.mTo(m) };
    }
    rooms.set(roomId, room);
  }
  if (!room.resuming) { conn.send(JSON.stringify({ t: 'error', error: '房间不是暂停对局' })); break; }
  const seat = room.red && room.red.name === name ? 1 : room.black && room.black.name === name ? -1 : 0;
  const occupiedRed = room.red && room.red.name === name;
  const occupiedBlack = room.black && room.black.name === name;
  if (!occupiedRed && !occupiedBlack) {
    const idErr = identityError(msg);
    if (idErr) { conn.send(JSON.stringify({ t: 'error', error: idErr })); break; }
    if (!room.red) { room.red = { id: newPlayerId(), name, avatar: pickAvatar((userStore.get(name) || {}).avatar) }; room.redConn = conn; }
    else if (!room.black) { room.black = { id: newPlayerId(), name, avatar: pickAvatar((userStore.get(name) || {}).avatar) }; room.blackConn = conn; }
    else { conn.send(JSON.stringify({ t: 'error', error: '房间已满' })); break; }
  } else {
    const s = occupiedRed ? 1 : -1;
    if (s === 1) room.redConn = conn; else room.blackConn = conn;
  }
  const myPlayer = (room.red && room.red.name === name) ? room.red : room.black;
  conn.playerId = myPlayer.id;
  conn.roomId = room.id;
  playerMap.set(myPlayer.id, { room: room.id, seat: seatOf(room, myPlayer.id) });
  conn.send(JSON.stringify(Object.assign(roomSnapshot(room), { t: 'resumed', you: myPlayer.id })));
  if (room.red && room.black && room.redConn && room.blackConn) {
    enterReadying(room, false);
  }
  console.log(`[房间 ${room.id}] ${name} 恢复进入`);
  break;
}
```

（实现时注意：`occupiedRed/occupiedBlack` 判断之后仍要用 `myPlayer` 取 id，不要重复查找）

- [ ] **Step 4: `GET /api/my-games`**

在 HTTP 路由区（`/api/bestmove` 附近）加：

```js
if (req.method === 'GET' && urlPath === '/api/my-games') {
  const u = new URL(req.url, 'http://x');
  const name = String(u.searchParams.get('name') || '');
  const store = prunePausedStore(loadPausedStore());
  writePausedStore(store);
  const games = [];
  for (const rec of Object.values(store)) {
    if (rec.red.name !== name && rec.black.name !== name) continue;
    games.push({
      room: rec.room,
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
```

- [ ] **Step 5: 验证（curl 级别）**

重启 node 后：

```bash
# 1) 用 node REPL 或写临时脚本模拟两连接打一局 → 发 pause → 对方 pause-accept
#    期望 server 日志 "已暂停保存" 且生成 rooms-store.json（手工核对 fen/moves/clocks）
# 2) curl "http://localhost:8082/api/my-games?name=联机测试丙" → 列表含该局
# 3) curl resume-room 用第三方名字 → 返回 "这局不是你俩的对局"
```

通过后提交：`git commit -m "服务端暂停保存与恢复：rooms-store.json 原子写、7天过期、仅原玩家可恢复"`。

---

### Task 7: 前端暂停按钮 + 大厅「我的对局」+ 恢复流程

**Files:**
- Modify: `public/index.html`（操作面板加 `⏸ 暂停`；大厅加 `#my-games-panel`）
- Modify: `public/js/app.js`（暂停/确认/恢复、renderMyGames、startPvp('resume')、start 处理 notations）
- Modify: `public/js/net.js`（`pauseOffer/pauseAccept/pauseDecline/resumeRoom` 便捷方法）
- Modify: `public/css/style.css`（我的对局列表样式）

**Interfaces:**
- Consumes: Task 6 的消息与 API；现有 `showConfirm/hideConfirm`、`startPvp(action, room)`、`btn-ready` 流程
- Produces: 用户可用的暂停/恢复闭环

- [ ] **Step 1: net.js 便捷方法**

```js
pauseOffer() { this.send({ t: 'pause' }); }
pauseAccept() { this.send({ t: 'pause-accept' }); }
pauseDecline() { this.send({ t: 'pause-decline' }); }
resumeRoom(room, name) { this.send({ t: 'resume-room', room, name }); }
```

- [ ] **Step 2: index.html**

操作面板 `.actions` 加 `<button id="btn-pause">⏸ 暂停</button>`；大厅 `#scene-lobby` 战绩面板之后加：

```html
<div class="my-games-panel" id="my-games-panel" style="display:none">
  <div class="stats-title">⏸ 我的对局（暂停保存）</div>
  <div id="my-games-list"></div>
</div>
```

- [ ] **Step 3: app.js —— 暂停与确认**

1) `bindNetEvents` 加：

```js
net.on('pause-offer', (m) => showConfirm('pause', '对方想暂停保存这局（棋局存档7天），同意吗？'));
net.on('pause-decline', () => { hideConfirm(); chatSys('对方拒绝了暂停'); });
net.on('paused', (m) => {
  FX.banner('对局已保存', { hold: 1200 });
  G.mode = 'lobby';
  hideEvalBar();
  if (G.clockTimer) clearInterval(G.clockTimer);
  FX.clear();
  abandonChessGame();
  showScene('lobby');
  updateLobbyNet();
  renderStatsPanel();
  renderMyGames();
});
```

（`resumed` 事件监听统一放在 Step 5，避免重复绑定）

2) `confirm-yes` 处理加分支：`if (kind === 'pause') G.net.pauseAccept();`
   `confirm-no` 加：`if (kind === 'pause') G.net.pauseDecline();`

3) `btn-pause` 绑定：

```js
$('btn-pause').onclick = () => {
  if (G.mode !== 'pvp' || !G.net || !G.net.connected) return;
  SFX.S.click();
  G.net.pauseOffer();
  chatSys('已请求暂停，等待对方同意…');
};
```

按钮显隐与 btn-hint 一致：`showScene` 中 `$('btn-pause').style.display = (name === 'game' && G.mode === 'pvp') ? '' : 'none';`

- [ ] **Step 4: 大厅「我的对局」**

```js
async function renderMyGames() {
  const panel = $('my-games-panel');
  if (!G.loggedIn || !G.myName) { panel.style.display = 'none'; return; }
  try {
    const resp = await fetch('/api/my-games?name=' + encodeURIComponent(G.myName));
    const j = await resp.json();
    const list = $('my-games-list');
    list.innerHTML = '';
    if (!j.ok || !j.games.length) { panel.style.display = 'none'; return; }
    panel.style.display = '';
    for (const g of j.games) {
      const div = document.createElement('div');
      div.className = 'my-game-item';
      const days = Math.max(1, Math.ceil(g.remainMs / 86400000));
      div.innerHTML = `
        <span class="mg-vs">${escapeHtml(g.redAvatar)} ${escapeHtml(g.redName)} <b>vs</b> ${escapeHtml(g.blackAvatar)} ${escapeHtml(g.blackName)}</span>
        <span class="mg-meta">已下 ${g.moveCount} 步 · 剩 ${days} 天</span>
        <button class="mg-enter">进入</button>`;
      div.querySelector('.mg-enter').onclick = () => resumePausedGame(g);
      list.appendChild(div);
    }
  } catch (e) { panel.style.display = 'none'; }
}

function resumePausedGame(g) {
  SFX.S.click();
  startPvp('resume', g.room);   // startPvp 已处理连接与模式切换
}
```

`startPvp` 的 `doAction` 里动作分发处（现有 `doPvpAction(action, room)`）加 `resume` 分支：

```js
if (action === 'resume') {
  G.mode = 'pvp';
  $('net-panel').style.display = '';
  $('btn-ready').style.display = 'none';
  $('room-code').textContent = room;
  G.net.resumeRoom(room, G.myName);
  return;
}
```

- [ ] **Step 5: `net.on('start')` 兼容恢复局**

在 start 处理里：`G.notations = [];` 改为 `G.notations = (m.notations || []).slice();`，并把 `G.lastMove = null` 后补 `G.lastMove = m.lastMove || null;`。

`net.on('resumed')` 后 UI 里 `btn-ready` 显示且文案「▶ 继续对局」：

```js
net.on('resumed', (m) => {
  syncFromSnapshot(m);
  if (m.status === 'readying') {
    $('btn-ready').style.display = '';
    $('btn-ready').textContent = '▶ 继续对局';
    $('room-code-hint').textContent = '暂停对局：双方点「继续对局」即可接着下';
  }
});
```

（`ready` 消息沿用现有 ready-update 流程；双方 ready 后服务端走 `startGame(room,false,true)`。）

- [ ] **Step 6: CSS**

```css
.my-games-panel {
  background: rgba(244,231,205,.1); border: 1px solid rgba(212,160,23,.35);
  border-radius: 14px; padding: 12px 18px; min-width: 560px;
}
.my-game-item { display: flex; align-items: center; gap: 14px; padding: 8px 4px; border-bottom: 1px solid rgba(212,160,23,.18); color: #f0e0b8; font-size: 14px; }
.my-game-item .mg-vs { flex: 1; }
.my-game-item .mg-meta { color: #b99c68; font-size: 12.5px; }
.my-game-item .mg-enter {
  font: inherit; font-size: 13.5px; padding: 6px 16px; border-radius: 8px; cursor: pointer;
  background: linear-gradient(180deg, #2e8b57, #1d6b3f); color: #fff; border: 1px solid #57b57a;
}
```

- [ ] **Step 7: 验证（ego 双人全流程）**

A、B 对战走 4 步 → A 点暂停 → B 同意 → 双方回大厅 → 「我的对局」出现该局 → A 点进入 → B 点进入 → 双方点「继续对局」→ 盘面/轮次/剩余计时与暂停前一致 → 继续走子正常同步。第三方账号进同一房间码 → 被拒。通过后提交：`git commit -m "前端暂停/恢复：暂停按钮、我的对局列表、继续对局"`。

---

### Task 8: 多分辨率验收（ego 截图）

**Files:**
- Modify: 按验收发现的问题修复（CSS 为主）
- 产出：截图记录（验收结论写进提交信息或回复）

**Interfaces:**
- Consumes: 前 7 个任务完成后的完整功能

- [ ] **Step 1: ego-browser 逐档验收**

用 ego-browser 打开公网地址（隧道在跑）或 `http://localhost:8082`，对每一档设置视口并截图：
`1920×1080`、`1366×768`、`1280×720`、`1024×768`、`390×844`。

每档检查：
- 左侧聊天栏（窄屏在棋盘下方）可见、输入框可点、emoji 条可见
- 棋盘上下头像条完整（头像/昵称/计时都不被裁）
- 暂停按钮、返回大厅按钮真实可点（不是被裁出屏幕）
- 发一个 emoji + 一个动作，动画不遮挡关键按钮

- [ ] **Step 2: 修复发现的问题并复验**

CSS 修复后重新截图确认；复验通过后提交：`git commit -m "多分辨率验收：1920/1366/1280/1024/390 全档通过"`

---

## 执行顺序与依赖

Task 1 → Task 2（需要 avatar 数据）→ Task 3 → Task 4/5（依赖 Task 3 的聊天栏 DOM）→ Task 6（独立，可并行）→ Task 7（依赖 6）→ Task 8（最后）。

## 收尾

- 重启本地 node 服务；隧道地址会变（重启 tunnel.js 会生成新地址）
- 全流程 ego 复验 + 公网地址给朋友实测
- 合并推送 GitHub（用户确认后）

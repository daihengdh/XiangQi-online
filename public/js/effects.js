/* effects.js — JJ象棋式演出特效
 * 大字提示：将军！/ 绝杀！/ 吃子斩击
 * 绝杀演出按杀法分类：重炮！！/ 马后炮！！/ 双车错！！等，各有专属配色与动画
 */
(function (root) {
  'use strict';

  const layer = () => document.getElementById('fx-layer');
  /* 棋盘覆盖特效挂在缩放层内：#board-scale 会随矮屏/窄屏 transform 缩放，
     604×668 逻辑坐标才能跟棋盘对齐（回退 #board-wrap 兼容旧结构） */
  const boardHost = () => document.getElementById('board-scale') || document.getElementById('board-wrap');

  function clear() {
    const l = layer();
    if (l) l.innerHTML = '';
  }

  /* 大字横幅：将军 / 绝杀 / 悔棋 等 */
  function banner(text, opts) {
    opts = opts || {};
    const l = layer();
    if (!l) return;
    const div = document.createElement('div');
    div.className = 'fx-banner' + (opts.cls ? ' ' + opts.cls : '');
    div.textContent = text;
    l.appendChild(div);
    if (opts.sub) {
      const sub = document.createElement('div');
      sub.className = 'fx-banner-sub';
      sub.textContent = opts.sub;
      l.appendChild(sub);
      setTimeout(() => sub.remove(), opts.hold || 1600);
    }
    const hold = opts.hold || 1500;
    setTimeout(() => { div.classList.add('fx-out'); }, hold - 400);
    setTimeout(() => div.remove(), hold + 50);
  }

  /* 吃子斩击：目标格上的斩痕 + 火花 */
  function slash(squareXY) {
    const host = boardHost();
    if (!host || !squareXY) return;
    const d = document.createElement('div');
    d.className = 'fx-slash';
    d.style.left = (squareXY.x - 40) + 'px';
    d.style.top = (squareXY.y - 40) + 'px';
    host.appendChild(d);
    for (let i = 0; i < 5; i++) {
      const sp = document.createElement('div');
      sp.className = 'fx-spark' + (i % 2 ? ' fx-spark-b' : '');
      sp.style.left = (squareXY.x - 3 + (Math.random() * 30 - 15)) + 'px';
      sp.style.top = (squareXY.y - 3 + (Math.random() * 30 - 15)) + 'px';
      sp.style.setProperty('--dx', (Math.random() * 60 - 30) + 'px');
      sp.style.setProperty('--dy', (Math.random() * 60 - 30) + 'px');
      host.appendChild(sp);
      setTimeout(() => sp.remove(), 650);
    }
    setTimeout(() => d.remove(), 650);
  }

  /* 落子涟漪 */
  function ripple(squareXY) {
    const host = boardHost();
    if (!host || !squareXY) return;
    const r = document.createElement('div');
    r.className = 'fx-ripple';
    r.style.left = squareXY.x + 'px';
    r.style.top = squareXY.y + 'px';
    host.appendChild(r);
    setTimeout(() => r.remove(), 700);
  }

  /* 吃子「吃」大字：金色圆环 + 手写大字，JJ 揭棋式演出 */
  function eatWord(squareXY) {
    const host = boardHost();
    if (!host || !squareXY) return;
    const d = document.createElement('div');
    d.className = 'fx-eat';
    d.textContent = '吃';
    d.style.left = squareXY.x + 'px';
    d.style.top = squareXY.y + 'px';
    host.appendChild(d);
    setTimeout(() => d.remove(), 620);
  }

  /* ---------- 杀法配置表：不同杀法 = 不同大字/配色/节奏 ---------- */
  const MATE_STYLES = {
    '重炮':   { cls: 'fx-style-cannon',   big: '重炮',   sym: '炮炮', color: '#ff5330', bg: 'rgba(255,70,20,.35)', quake: true },
    '马后炮': { cls: 'fx-style-horsec',   big: '马后炮', sym: '馬炮', color: '#ffb03a', bg: 'rgba(255,170,50,.3)', quake: true },
    '天地炮': { cls: 'fx-style-cannon',   big: '天地炮', sym: '炮',   color: '#ff8f1f', bg: 'rgba(255,140,30,.32)', quake: true },
    '沉底炮': { cls: 'fx-style-cannon',   big: '沉底炮', sym: '炮',   color: '#ff7b2d', bg: 'rgba(255,110,40,.3)', quake: false },
    '夹车炮': { cls: 'fx-style-rookc',    big: '夹车炮', sym: '車炮', color: '#ffd24d', bg: 'rgba(230,180,40,.3)', quake: true },
    '双车错': { cls: 'fx-style-doubleR',  big: '双车错', sym: '車車', color: '#ff4040', bg: 'rgba(255,40,40,.35)', quake: true },
    '铁门栓': { cls: 'fx-style-iron',     big: '铁门栓', sym: '門',   color: '#c8d4e8', bg: 'rgba(150,180,230,.3)', quake: true },
    '闷宫':   { cls: 'fx-style-cage',     big: '闷宫',   sym: '宮',   color: '#b06ef0', bg: 'rgba(150,80,230,.3)',  quake: false },
    '卧槽马': { cls: 'fx-style-horse',    big: '卧槽马', sym: '馬',   color: '#ff9d2e', bg: 'rgba(255,150,40,.3)',  quake: true },
    '挂角马': { cls: 'fx-style-horse',    big: '挂角马', sym: '馬',   color: '#ffcf5c', bg: 'rgba(255,200,80,.3)',  quake: true },
    '高吊马': { cls: 'fx-style-horse',    big: '高吊马', sym: '馬',   color: '#ffc466', bg: 'rgba(255,190,90,.3)',  quake: false },
    '小卒刺将': { cls: 'fx-style-pawn',   big: '小卒刺将', sym: '卒', color: '#63d05c', bg: 'rgba(70,200,60,.3)',  quake: true },
    '二鬼拍门': { cls: 'fx-style-pawn',   big: '二鬼拍门', sym: '卒卒', color: '#7ee877', bg: 'rgba(90,220,80,.32)', quake: true },
    '白脸将': { cls: 'fx-style-face',     big: '白脸将', sym: '對將', color: '#e8e8f0', bg: 'rgba(200,200,220,.3)', quake: false },
    '双将':   { cls: 'fx-style-double',   big: '双将',   sym: '將',   color: '#ff2e63', bg: 'rgba(255,30,90,.35)', quake: true },
    '海底捞月': { cls: 'fx-style-moon',   big: '海底捞月', sym: '月', color: '#5ad0e8', bg: 'rgba(70,190,230,.32)', quake: true },
    // 兜底类型（按攻击子命名）
    '车胜':   { cls: 'fx-style-doubleR',  big: '车胜',   sym: '車',   color: '#ff6a4a', bg: 'rgba(255,90,60,.32)', quake: true },
    '炮胜':   { cls: 'fx-style-cannon',   big: '炮胜',   sym: '炮',   color: '#ff8f3a', bg: 'rgba(255,130,50,.3)', quake: true },
    '马胜':   { cls: 'fx-style-horse',    big: '马胜',   sym: '馬',   color: '#ffb85c', bg: 'rgba(255,170,80,.3)', quake: true },
    '兵胜':   { cls: 'fx-style-pawn',     big: '兵胜',   sym: '兵',   color: '#75d86e', bg: 'rgba(80,210,70,.3)', quake: true },
    '绝杀':   { cls: 'fx-style-default',  big: '绝杀',   sym: '',    color: '#ffd34d', bg: 'rgba(255,160,40,.3)', quake: true },
  };

  /* 绝杀全屏演出：杀法专属大字 + 胜方字 + 印章 */
  function mate(winnerColor, mateType) {
    const l = layer();
    if (!l) return;
    const style = MATE_STYLES[mateType] || { cls: 'fx-style-default', big: mateType || '绝杀', sym: '', color: '#ffd34d', bg: 'rgba(255,160,40,.3)', quake: true, stroke: '#8a2b0f', shadow: 'rgba(255,80,20,.9)' };

    // 震屏
    if (style.quake) {
      const app = document.querySelector('.app');
      if (app) {
        app.classList.add('fx-quake');
        setTimeout(() => app.classList.remove('fx-quake'), 700);
      }
    }
    // 杀法专属色调光晕
    const glow = document.createElement('div');
    glow.className = 'fx-glow';
    if (style.bg) glow.style.background = 'radial-gradient(ellipse at center, ' + style.bg + ', transparent 75%)';
    l.appendChild(glow);
    setTimeout(() => glow.remove(), 1800);

    // 胜方左右对撞大字
    const left = document.createElement('div');
    left.className = 'fx-collision fx-left';
    left.textContent = winnerColor === 1 ? '红' : '黑';
    left.style.color = winnerColor === 1 ? '#e0452c' : '#1d1a26';
    const right = document.createElement('div');
    right.className = 'fx-collision fx-right';
    right.textContent = '胜';
    l.appendChild(left); l.appendChild(right);
    setTimeout(() => { left.remove(); right.remove(); }, 2000);

    // 杀法专属印章（大字！）
    const seal = document.createElement('div');
    seal.className = 'fx-seal ' + style.cls;
    seal.textContent = (style.big || '绝杀') + '！！';
    if (style.color) {
      seal.style.color = style.color;
      const stroke = style.stroke || 'rgba(40,20,8,.9)';
      const glow = style.shadow || style.color;
      seal.style.webkitTextStroke = '2px ' + stroke;
      seal.style.textShadow = '0 0 34px ' + glow + ', 0 6px 0 rgba(40,20,8,.85), 0 14px 40px rgba(0,0,0,.75)';
    }
    l.appendChild(seal);

    // 棋子符号残影（对称散开）
    if (style.sym) {
      for (let side = 0; side < 2; side++) {
        const sym = document.createElement('div');
        sym.className = 'fx-mate-sym' + (side ? ' fx-mate-sym-r' : '');
        sym.textContent = style.sym;
        if (style.color) { sym.style.color = style.color; sym.style.textShadow = '0 0 26px ' + style.color; }
        l.appendChild(sym);
        setTimeout(() => sym.remove(), 1900);
      }
    }

    setTimeout(() => { seal.classList.add('fx-out'); }, 1700);
    setTimeout(() => { seal.remove(); glow.remove(); }, 2300);
  }

  /* 胜负结算面板：红方胜/黑方胜/和棋 + 杀法副标题 + 操作按钮
   * subText：调用方覆盖副标题（如揭棋「六十回合无吃子无翻子」），缺省走通用文案表 */
  function result(winner, reason, mateType, buttons, subText) {
    const texts = { 1: '红方胜', [-1]: '黑方胜', 0: '和棋' };
    const reasons = { checkmate: '绝杀', stalemate: '困毙', resign: '认输', timeout: '超时', agreement: '协议和棋', sixty: '六十回合无吃子', bare: '双方仅剩将帅', abandon: '对方离开', perpetual: '长将判负', repetition: '重复局面判和' };
    const l = layer();
    if (!l) return;
    const box = document.createElement('div');
    box.className = 'fx-result' + (winner === 0 ? ' fx-result-draw' : '');
    const sub = mateType ? ('绝杀 · ' + mateType) : (subText || reasons[reason] || reason);
    box.innerHTML =
      '<div class="fx-result-title">' + texts[winner] + '</div>' +
      '<div class="fx-result-reason">' + sub + '</div>' +
      '<div class="fx-result-btns"></div>';
    const btnBox = box.querySelector('.fx-result-btns');
    if (buttons && buttons.length) {
      buttons.forEach((b) => {
        const btn = document.createElement('button');
        btn.className = 'fx-result-btn' + (b.primary ? ' primary' : '');
        btn.textContent = b.text;
        btn.onclick = b.onClick;
        btnBox.appendChild(btn);
      });
    }
    l.appendChild(box);
    return box;
  }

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

  /* 互动动作：泼水 / 番茄 / 鸡蛋（1.6s，canvas 粒子，不碰棋盘）
   * 目标点：顶部居中对方头像区；从自己一侧抛出，命中后溅开 */
  const ACTION_STYLE = {
    water:  { main: '#4fc3f7', sub: '#b3e5fc', n: 90, spMin: 4, spMax: 11, grav: 0.34, rMin: 2, rMax: 6, arc: 100 },
    tomato: { main: '#e53935', sub: '#ff8a80', n: 70, spMin: 6, spMax: 13, grav: 0.5,  rMin: 2.5, rMax: 7, arc: 70 },
    egg:    { main: '#f2b10a', sub: '#fff8dc', n: 80, spMin: 3, spMax: 9,  grav: 0.42, rMin: 2.5, rMax: 8, arc: 85, edge: 'rgba(150,105,10,.6)' },
    slipper:{ main: '#8d6e63', sub: '#d7ccc8', n: 60, spMin: 4, spMax: 10, grav: 0.45, rMin: 2, rMax: 5, arc: 80 },
    cake:   { main: '#f8bbd0', sub: '#fff8e1', n: 80, spMin: 3, spMax: 10, grav: 0.4,  rMin: 2, rMax: 6, arc: 95 },
  };

  function action(kind, seat) {
    if (kind === 'flower') return flowerRain();
    const l = layer();
    if (!l) return;
    const st = ACTION_STYLE[kind] || ACTION_STYLE.water;
    const cv = document.createElement('canvas');
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    l.appendChild(cv);
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    // 对方头像大致在顶部居中（棋盘上方玩家条）
    const tx = W / 2, ty = 120;
    // 出手点：自己一侧（下方）
    const sx = W / 2, sy = H * 0.72;
    const FLY = 0.55;           // 飞行时间（秒）
    const parts = [];
    let burst = false;
    const t0 = performance.now();

    (function frame(now) {
      const el = (now - t0) / 1000;
      if (el > 1.6) { cv.remove(); return; }
      ctx.clearRect(0, 0, W, H);

      if (el < FLY) {
        // 抛物线：起点 → 对方头像区
        const k = el / FLY;
        const x = sx + (tx - sx) * k;
        const y = sy + (ty - sy) * k - Math.sin(Math.PI * k) * st.arc;
        if (kind === 'water') {
          // 水柱尾迹
          for (let i = 0; i < 8; i++) {
            const kk = Math.max(0, k - i * 0.045);
            const px = sx + (tx - sx) * kk;
            const py = sy + (ty - sy) * kk - Math.sin(Math.PI * kk) * st.arc;
            ctx.globalAlpha = 0.55 * (1 - i / 8);
            ctx.fillStyle = st.sub;
            ctx.beginPath(); ctx.arc(px, py, 7 - i * 0.6, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 0.95; ctx.fillStyle = st.main;
          ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 'tomato') {
          // 红番茄 + 高光 + 绿蒂
          ctx.globalAlpha = 1; ctx.fillStyle = st.main;
          ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = st.sub;
          ctx.beginPath(); ctx.arc(x - 3, y - 3, 2.6, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#4caf50';
          ctx.beginPath();
          ctx.moveTo(x, y - 8); ctx.lineTo(x + 6, y - 13); ctx.lineTo(x + 1, y - 10);
          ctx.closePath(); ctx.fill();
        } else if (kind === 'slipper') {
          // 拖鞋：旋转的椭圆鞋底 + 鞋带
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(-0.6 + k * 1.3);
          ctx.fillStyle = '#8d6e63';
          ctx.beginPath(); ctx.ellipse(0, 0, 12, 6, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#5d4037'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(-5, -4); ctx.quadraticCurveTo(0, -7, 5, -4); ctx.stroke();
          ctx.restore();
        } else if (kind === 'cake') {
          // 蛋糕：粉色糕体 + 奶油顶 + 樱桃
          ctx.fillStyle = '#f8bbd0';
          ctx.fillRect(x - 8, y - 5, 16, 10);
          ctx.fillStyle = '#fff8e1';
          ctx.beginPath(); ctx.arc(x, y - 5, 8, Math.PI, 0); ctx.fill();
          ctx.fillStyle = '#e53935';
          ctx.beginPath(); ctx.arc(x, y - 11, 2.4, 0, Math.PI * 2); ctx.fill();
        } else {
          // 鸡蛋：蛋白椭圆 + 蛋黄（浅色盘面上加描边保证可见）
          ctx.globalAlpha = 1; ctx.fillStyle = st.sub;
          ctx.beginPath(); ctx.ellipse(x, y, 7.5, 10, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = st.edge; ctx.lineWidth = 1; ctx.stroke();
          ctx.fillStyle = st.main;
          ctx.beginPath(); ctx.arc(x, y + 1, 4.5, 0, Math.PI * 2); ctx.fill();
        }
      } else if (!burst) {
        burst = true;
        // 命中：在目标点炸开粒子
        for (let i = 0; i < st.n; i++) {
          const a = (Math.random() - 0.5) * Math.PI;
          const sp = st.spMin + Math.random() * (st.spMax - st.spMin);
          parts.push({
            x: tx + (Math.random() - 0.5) * 80,
            y: ty + (Math.random() - 0.5) * 40,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 3,
            r: st.rMin + Math.random() * (st.rMax - st.rMin),
            life: 1,
            c: Math.random() < 0.35 ? st.sub : st.main,
          });
        }
      }

      if (burst) {
        for (const p of parts) {
          p.x += p.vx; p.y += p.vy; p.vy += st.grav; p.life -= 0.013;
          if (p.life <= 0) continue;
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.fillStyle = p.c;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
          if (st.edge) { ctx.strokeStyle = st.edge; ctx.lineWidth = 1; ctx.stroke(); }
        }
        // 命中冲击圈
        const eb = el - FLY;
        if (eb < 0.5) {
          ctx.globalAlpha = 0.5 * (1 - eb * 2);
          ctx.strokeStyle = st.main; ctx.lineWidth = 4;
          ctx.beginPath(); ctx.arc(tx, ty, 30 + eb * 130, 0, Math.PI * 2); ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(frame);
    })(t0);
  }

  /* ---------- 献花：花瓣雨（全屏飘落，不挡交互） ---------- */
  function flowerRain() {
    const l = layer();
    if (!l) return;
    const cv = document.createElement('canvas');
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    l.appendChild(cv);
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    const COLORS = ['#ff8fb1', '#ffc2d1', '#ff5d8f', '#fff0f3', '#e86a92'];
    const parts = [];
    for (let i = 0; i < 64; i++) {
      parts.push({
        x: Math.random() * W, y: -20 - Math.random() * H * 0.4,
        vx: (Math.random() - 0.5) * 0.6, vy: 1.6 + Math.random() * 2.2,
        rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.09,
        r: 3 + Math.random() * 4, c: COLORS[(Math.random() * COLORS.length) | 0],
        sway: Math.random() * Math.PI * 2,
      });
    }
    const t0 = performance.now();
    (function frame(now) {
      const el = (now - t0) / 1000;
      if (el > 2.4) { cv.remove(); return; }
      ctx.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.sway += 0.03;
        p.x += p.vx + Math.sin(p.sway) * 0.5;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.y > H + 20) { p.y = -20; p.x = Math.random() * W; }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      requestAnimationFrame(frame);
    })(t0);
  }

  /* 头像旁互动气泡：side='me'|'opp'（视角侧） */
  function cheer(side, text) {
    const l = layer();
    if (!l) return;
    const el = document.getElementById(side === 'me' ? 'me-card' : 'opp-card');
    const b = document.createElement('div');
    b.className = 'fx-cheer';
    b.textContent = text;
    if (el) {
      const r = el.getBoundingClientRect();
      b.style.left = (r.left + r.width * 0.5) + 'px';
      b.style.top = Math.max(24, r.top - 6) + 'px';
    } else {
      b.style.left = '50%';
      b.style.top = '25%';
    }
    l.appendChild(b);
    setTimeout(() => b.remove(), 1900);
  }

  /* 催一催：头像卡抖动 */
  function shakeCard(side) {
    const el = document.getElementById(side === 'me' ? 'me-card' : 'opp-card');
    if (!el) return;
    el.classList.remove('fx-shake');
    void el.offsetWidth;   // 强制重排，连续点击也能重新播放动画
    el.classList.add('fx-shake');
    setTimeout(() => el.classList.remove('fx-shake'), 460);
  }

  /* 结算烟花：全屏多轮爆炸 */
  function fireworks() {
    const l = layer();
    if (!l) return;
    const cv = document.createElement('canvas');
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    l.appendChild(cv);
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    const parts = [];
    const flashes = [];   // 爆炸中心光球（让烟花有「炸开」的瞬间感）
    const COLORS = ['#ffd34d', '#ff6b6b', '#4fc3f7', '#7ee877', '#ff9f43', '#e056fd', '#ffffff'];
    function burst(cx, cy, n) {
      const c = COLORS[(Math.random() * COLORS.length) | 0];
      flashes.push({ x: cx, y: cy, life: 1 });
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, sp = 2.4 + Math.random() * 6;
        parts.push({
          x: cx, y: cy, px: cx, py: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          life: 1, c: Math.random() < 0.25 ? '#fff' : c, r: 1.4 + Math.random() * 2.2,
        });
      }
    }
    const bursts = [0, 180, 360, 540, 760, 980].map((t, i) => ({
      t, x: W * (0.12 + Math.random() * 0.76), y: H * (0.1 + Math.random() * 0.42), n: 70 + i * 10,
    }));
    const t0 = performance.now();
    (function frame(now) {
      const el = now - t0;
      if (el > 3000) { cv.remove(); return; }
      ctx.clearRect(0, 0, W, H);
      for (const b of bursts) if (el >= b.t && !b.done) { b.done = true; burst(b.x, b.y, b.n); }
      for (const f of flashes) {
        f.life -= 0.055;
        if (f.life <= 0) continue;
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, 95);
        g.addColorStop(0, 'rgba(255,255,230,' + (0.6 * f.life).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(255,180,80,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(f.x, f.y, 95, 0, Math.PI * 2); ctx.fill();
      }
      for (const p of parts) {
        const ox = p.x, oy = p.y;
        p.x += p.vx; p.y += p.vy; p.vy += 0.04; p.vx *= 0.985; p.life -= 0.008;
        if (p.life <= 0) continue;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.strokeStyle = p.c;
        ctx.lineWidth = Math.max(1.6, p.r * 1.15);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(p.x, p.y); ctx.stroke();   // 拖尾
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(frame);
    })(t0);
  }

  /* 结算落叶（输棋）：绿叶/黄叶飘落 */
  function leaves() {
    const l = layer();
    if (!l) return;
    const cv = document.createElement('canvas');
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    l.appendChild(cv);
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    const COLORS = ['#8d9e5b', '#b5a642', '#c98b3a', '#6e8b4a'];
    const parts = [];
    for (let i = 0; i < 34; i++) {
      parts.push({
        x: Math.random() * W, y: -20 - Math.random() * H * 0.5,
        vx: (Math.random() - 0.5) * 0.8, vy: 1.2 + Math.random() * 1.8,
        rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.1,
        r: 3.5 + Math.random() * 3.5, c: COLORS[(Math.random() * COLORS.length) | 0],
        sway: Math.random() * Math.PI * 2,
      });
    }
    const t0 = performance.now();
    (function frame(now) {
      const el = (now - t0) / 1000;
      if (el > 2.6) { cv.remove(); return; }
      ctx.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.sway += 0.025;
        p.x += p.vx + Math.sin(p.sway) * 0.7;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.y > H + 20) { p.y = -20; p.x = Math.random() * W; }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.45, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      requestAnimationFrame(frame);
    })(t0);
  }

  root.FX = {
    clear, banner, slash, ripple, eatWord, mate, result, emojiBubble, action,
    cheer, shakeCard, fireworks, leaves, flowerRain, MATE_STYLES,
  };
})(window);

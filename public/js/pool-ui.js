/* pool-ui.js — 桌球渲染与交互（scene-pool 全部逻辑；pool-phys/rules/ai 无 DOM，本文件独占 UI） */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const P = window.PoolPhys;
  const PR = window.PoolRules;   // Task 12 回合流转
  const PA = window.PoolAi;      // Task 12 AI 出杆

  function showScene(name) {
    document.querySelectorAll('.scene').forEach(s => s.classList.remove('active'));
    $(name).classList.add('active');
    const inPoolGame = name === 'scene-pool';
    $('btn-back').style.display = inPoolGame ? '' : 'none';
    $('mode-tag').textContent = inPoolGame ? '桌球对战' : '大厅';
  }

  let G = null;   // 全局球局状态：{ state, rs, level, first, phase: 'aim'|'pull'|'rolling'|'ai-thinking'|'ball-in-hand'|'over', angle, power, spin, mouse }

  /* 逻辑 mm → canvas px：球桌画布 2850×1580 逻辑尺寸，SCALE 动态（P-1：随视口宽收缩，保球桌+侧栏同屏），
   * HiDPI 放大；toLogic 按 rect 实宽派生天然兼容任意 SCALE */
  let SCALE = 0.5;
  /* 球桌可用宽度 = 视口宽 − 侧栏与场景留白。侧栏宽取自 CSS 断点（>1100px 340 / 901-1100px 300；
   * ≤900px 时侧栏换行到下方不再占位，只留场景 padding 28 + flex gap 14 ≈ 42） */
  function sidebarReserve() {
    if (window.innerWidth <= 900) return 42;
    return 340 + 42;
  }
  function fitCanvas() {
    const cv = $('pool-board');
    const dpr = window.devicePixelRatio || 1;
    SCALE = Math.max(0.25, Math.min(0.5, (window.innerWidth - sidebarReserve()) / P.TABLE_W));
    const w = P.TABLE_W * SCALE, h = P.TABLE_H * SCALE;
    cv.width = w * dpr; cv.height = h * dpr;
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    cv.getContext('2d').setTransform(dpr * SCALE, 0, 0, dpr * SCALE, 0, 0);
  }

  /* 窄屏兜底：SCALE 下限 0.25 仍放不下（视口 < 0.25×2850+侧栏 ≈ 1062px）时对球桌整体 transform
   * 二次缩放（原 <660 逻辑泛化为「实测放不下才缩」）；toLogic 按 rect 实宽派生，二次缩放同样兼容 */
  function fitPoolScale() {
    const wrap = $('pool-wrap');
    const scaleEl = $('pool-scale');
    if (!wrap || !scaleEl) return;
    const w = P.TABLE_W * SCALE, h = P.TABLE_H * SCALE;
    const avail = window.innerWidth - sidebarReserve();
    if (avail < w) {
      const s = avail / w;
      scaleEl.style.transform = 'scale(' + s + ')';
      scaleEl.style.transformOrigin = 'top left';
      wrap.style.width = Math.round(w * s) + 'px';
      wrap.style.height = Math.round(h * s) + 'px';
    } else {
      scaleEl.style.transform = '';
      wrap.style.width = '';
      wrap.style.height = '';
    }
  }

  /* 鼠标位置 → 逻辑 mm 坐标。除数按 rect 实宽派生（k = 画布 CSS 宽 / 逻辑宽 = SCALE×s）：
   * 窄屏 fitPoolScale 给 #pool-scale 加 scale(s) 变换后，getBoundingClientRect 返回缩放后尺寸，
   * 恒除 SCALE 会把坐标膨胀 1/s 倍（s≈0.25 时拖 1/4 距离即满力）。画布 CSS 高宽比恒等于
   * TABLE_H/W（transform-origin top left），用 width 派生即可同时覆盖 x/y */
  function toLogic(e) {
    const r = $('pool-board').getBoundingClientRect();
    const k = r.width / P.TABLE_W;   // = SCALE×s（s=1 时恰为 SCALE，与未缩放行为一致）
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  }

  /* 渲染：台面、库边、袋口、球、球杆、辅助线 */
  function render() {
    if (!G) return;   // leave 置空后可能残留的一帧：直接跳过
    const ctx = $('pool-board').getContext('2d');
    /* 台面与库边 */
    ctx.clearRect(0, 0, P.TABLE_W, P.TABLE_H);
    ctx.fillStyle = '#0b5e2a';
    ctx.fillRect(0, 0, P.TABLE_W, P.TABLE_H);
    ctx.strokeStyle = '#5a3a1e'; ctx.lineWidth = 40;
    ctx.strokeRect(0, 0, P.TABLE_W, P.TABLE_H);           // 木框
    /* 袋口 */
    for (const p of P.POCKETS) {
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7);
      ctx.fillStyle = '#111'; ctx.fill();
    }
    /* 球 */
    const balls = [ { id: 0, ...G.state.cue }, ...G.state.balls ].filter(b => !b.potted);
    for (const b of balls) {
      ctx.beginPath(); ctx.arc(b.x, b.y, P.BALL_R, 0, 7);
      ctx.fillStyle = ballColor(b.id);
      ctx.fill();
      if (b.id >= 9 && b.id <= 15) {                      // 花色画白条
        ctx.save(); ctx.beginPath(); ctx.arc(b.x, b.y, P.BALL_R, 0, 7); ctx.clip();
        ctx.fillStyle = '#fff'; ctx.fillRect(b.x - P.BALL_R, b.y - P.BALL_R * 0.45, P.BALL_R * 2, P.BALL_R * 0.9);
        ctx.restore();
      }
      if (b.id === 8) { /* 黑 8 画 8 字省略：实心黑+白圈数字 */ }
      /* 球号 */
      ctx.fillStyle = '#222'; ctx.font = '18px sans-serif'; ctx.textAlign = 'center';
      if (b.id !== 0) ctx.fillText(String(b.id), b.x, b.y + 6);
    }
    /* 瞄准辅助线（phase==='aim' 或 'pull' 且轮到玩家） */
    if ((G.phase === 'aim' || G.phase === 'pull') && G.rs.turn === 'player' && !G.state.cue.potted) {
      drawCueStick(ctx);
      drawAimGuide(ctx);
    }
  }

  function drawCueStick(ctx) {
    const cue = G.state.cue;
    const dir = { x: Math.cos(G.angle), y: Math.sin(G.angle) };
    const back = G.phase === 'pull' ? Math.min(360, G.pullBack || 0) : 70;
    const tail = { x: cue.x - dir.x * (P.BALL_R + back + 170), y: cue.y - dir.y * (P.BALL_R + back + 170) };
    const butt = { x: tail.x - dir.x * 55, y: tail.y - dir.y * 55 };
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#d8a45e';
    ctx.lineWidth = 18;
    ctx.beginPath(); ctx.moveTo(butt.x, butt.y); ctx.lineTo(tail.x, tail.y); ctx.stroke();
    ctx.strokeStyle = '#f4dfb3';
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(tail.x, tail.y); ctx.lineTo(cue.x - dir.x * (P.BALL_R + 3), cue.y - dir.y * (P.BALL_R + 3)); ctx.stroke();
    ctx.restore();
  }

  function drawAimGuide(ctx) {
    const cue = G.state.cue;
    const dir = { x: Math.cos(G.angle), y: Math.sin(G.angle) };
    /* 找母球射线最近碰撞球（几何：线-圆求交，跳过 potted） */
    const hit = raycastCue(cue, dir);
    if (!hit) {
      /* P-2：空当无目标球也画 200mm 方向短虚线，瞄准方向始终有反馈（评审 Minor 5 / Task 14 P-2） */
      ctx.setLineDash([12, 10]);
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cue.x, cue.y);
      ctx.lineTo(cue.x + dir.x * 200, cue.y + dir.y * 200);
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    /* 母球行进虚线 */
    ctx.setLineDash([12, 10]);
    ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cue.x, cue.y); ctx.lineTo(hit.ghost.x, hit.ghost.y); ctx.stroke();
    ctx.setLineDash([]);
    /* 幽灵球轮廓 */
    ctx.beginPath(); ctx.arc(hit.ghost.x, hit.ghost.y, P.BALL_R, 0, 7);
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.stroke();
    /* 目标球方向线：幽灵球心→目标球心延长 */
    const t = hit.ball;
    const dx = t.x - hit.ghost.x, dy = t.y - hit.ghost.y;
    const d = Math.hypot(dx, dy) || 1;
    ctx.strokeStyle = 'rgba(255,230,120,.9)';
    ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(t.x + dx / d * 300, t.y + dy / d * 300); ctx.stroke();
    /* 母球偏转线（切向 + 击球点影响）：高杆前伸、低杆后缩、塞侧偏 */
    const tangent = { x: -dy / d, y: dx / d };
    const dot = dir.x * tangent.x + dir.y * tangent.y;
    const spin = G.spin || { x: 0, y: 0 };
    /* 塞侧偏：垂直于出杆方向 (-dir.y, dir.x) 按 spin.x 侧偏（右塞为正），系数与高/低杆同量级 */
    const side = { x: -dir.y * spin.x * 120, y: dir.x * spin.x * 120 };
    const off = {
      x: tangent.x * dot * 200 + dir.x * spin.y * 220 + side.x,
      y: tangent.y * dot * 200 + dir.y * spin.y * 220 + side.y,
    };
    ctx.strokeStyle = 'rgba(160,220,255,.9)';
    ctx.beginPath(); ctx.moveTo(hit.ghost.x, hit.ghost.y);
    ctx.lineTo(hit.ghost.x + off.x, hit.ghost.y + off.y); ctx.stroke();
  }

  /* 射线求交：母球中心沿 dir 的最近目标球（碰撞时母球心位于 ghost=目标心-dir*2R 处） */
  function raycastCue(cue, dir) {
    let best = null;
    for (const b of G.state.balls) {
      if (b.potted) continue;
      const ex = b.x - cue.x, ey = b.y - cue.y;
      const proj = ex * dir.x + ey * dir.y;
      if (proj <= 0) continue;
      const perp = Math.abs(ex * dir.y - ey * dir.x);
      if (perp > P.BALL_R * 2) continue;
      const gx = cue.x + dir.x * (proj - Math.sqrt(Math.max(0, (P.BALL_R*2)**2 - perp*perp)));
      const gy = cue.y + dir.y * (proj - Math.sqrt(Math.max(0, (P.BALL_R*2)**2 - perp*perp)));
      if (!best || proj < best.proj) best = { ball: b, proj, ghost: { x: gx, y: gy } };
    }
    return best;
  }

  function ballColor(id) {
    if (id === 0) return '#f8f6f0';
    if (id === 8) return '#1a1a1a';
    const solids = ['#d43b2e','#d4823c','#c9a227','#2e7d43','#1f5c99','#3b2e83','#7c2e5e'];
    if (id <= 7) return solids[id - 1];
    return solids[id - 9];   // 花色同色系，白条区分
  }

  function enter(firstPlayer, level) {
    /* 重入清理（新一局按钮直接 enter，不经过 leave）：作废上一局 AI 计时器、摘自由球监听 */
    if (G) {
      if (G.aiTimer) clearTimeout(G.aiTimer);
      removePoolPointerListeners();
    }
    showScene('scene-pool');
    $('game-switch').value = 'pool';
    G = {
      state: P.rackBalls(),
      rs: PoolRules.newGame(firstPlayer),
      level: level,
      first: firstPlayer,
      phase: 'aim',   // aim → pull → rolling → ai-thinking / ball-in-hand → over
      angle: 0,
      power: 0,
      pullStart: null,
      pullBack: 0,
      spin: { x: 0, y: 0 },
      mouse: null,
      onShotDone: null,   // 接规则流转（下方赋值 onShotDone）
      onGameOver: null,   // 预留结算钩子（Task 13 战绩走 showGameOver 内联上报）
      aiTimer: null,      // AI 思考 setTimeout 句柄（leave 时清除，防换局后旧回调开火）
      lastSim: null,
    };
    G.onShotDone = onShotDone;
    fitCanvas();
    fitPoolScale();
    cancelAnimationFrame(rafId);   // 防重复进入叠加渲染循环
    /* 复位上一局残留 UI：力度条、击球点按钮/弹层（弹层重绘使红点回中）、难度高亮随开局弹窗同步 */
    updatePowerBar(0);
    $('pool-spin-btn').textContent = '🎯 击球点：居中';
    $('pool-spin-popup').style.display = 'none';
    drawSpinDisc();
    document.querySelectorAll('#pool-level-panel .ai-levels button[data-lv]').forEach(b =>
      b.classList.toggle('sel', +b.dataset.lv === (level || 3)));
    $('pool-status').textContent = firstPlayer === 'player' ? '你先开球，瞄准后拉杆击球' : 'AI 先开球';
    loop();
    if (G.rs.turn === 'ai') aiTurn();   // AI 先手：直接进入 AI 回合
  }

  function leave() {
    cancelAnimationFrame(rafId);   // 停渲染循环
    if (G && G.aiTimer) clearTimeout(G.aiTimer);   // 作废在算 AI（同象棋 thinkToken 思路）
    removePoolPointerListeners();
    G = null;                      // 重置状态
    showScene('scene-lobby');
  }

  /* ---------- 大厅卡片与开局弹窗（照 app.js dialog-pve 的 .overlay 开关写法） ---------- */
  const SFX = window.SFX;
  $('card-pool-pve').onclick = () => { SFX.S.click(); $('dialog-pool').classList.add('show'); };
  $('pool-cancel').onclick = () => $('dialog-pool').classList.remove('show');
  $('pool-start').onclick = () => {
    SFX.S.click();
    $('dialog-pool').classList.remove('show');
    const sel = $('pool-first').value;
    const first = sel === 'random' ? (Math.random() < .5 ? 'player' : 'ai') : sel;
    enter(first, +$('pool-level').value);
  };

  /* 对局中切难度（照象棋 ai-levels 交互；app.js 全局绑定已 scope 到 #ai-level-panel，桌球侧自管） */
  document.querySelectorAll('#pool-level-panel .ai-levels button[data-lv]').forEach(btn => {
    btn.onclick = () => {
      if (!G) return;   // 未在局中点击无效果
      G.level = +btn.dataset.lv;
      document.querySelectorAll('#pool-level-panel .ai-levels button[data-lv]').forEach(b => b.classList.toggle('sel', b === btn));
      SFX.S.click();
    };
  });

  /* 新一局：以当前局的先手/难度重入 enter（enter 内部完成旧局计时器/监听清理后全新开局） */
  $('pool-restart').onclick = () => {
    SFX.S.click();
    if (!G) return;
    const first = G.first, level = G.level;
    enter(first, level);
  };

  /* 认输：等价被判负结算（战绩按负场记录，与犯规判负一致）；仅玩家回合可点 */
  $('pool-resign').onclick = () => {
    SFX.S.click();
    if (!G || G.phase !== 'aim' || G.rs.turn !== 'player') return;   // phase 守卫：滚动/AI思考/自由球/已结束不可认输
    G.phase = 'over';
    G.rs.phase = 'over';
    G.rs.winner = 'ai';
    showGameOver('ai');
  };

  /* ---------- Pointer Events 交互：瞄准、拉杆、自由球统一走 pointer capture；鼠标浏览器也由 PointerEvent 覆盖 ---------- */
  const cv = $('pool-board');
  let activePointerId = null;

  function pointerButtons(e) { return e.pointerType === 'mouse' ? e.buttons : 1; }
  function pointFor(e) { return toLogic(e); }
  function updateAim(e) {
    if (!G || G.phase !== 'aim' || G.rs.turn !== 'player') return;
    const m = pointFor(e);
    G.angle = Math.atan2(m.y - G.state.cue.y, m.x - G.state.cue.x);
  }
  function updatePull(e) {
    if (!G || G.phase !== 'pull' || G.rs.turn !== 'player') return;
    const m = pointFor(e);
    const start = G.pullStart || G.state.cue;
    const dx = m.x - start.x, dy = m.y - start.y;
    const back = Math.hypot(dx, dy);
    G.power = Math.min(1, Math.max(0, back / 300));
    G.pullBack = back;
    updatePowerBar(G.power);
  }
  function resetPull() {
    if (G) G.pullBack = 0;
    if (G) G.pullStart = null;
  }
  function finishPull() {
    if (!G || G.phase !== 'pull' || G.rs.turn !== 'player') return;
    const power = G.power || 0;
    if (power < 0.05) { G.phase = 'aim'; resetPull(); updatePowerBar(0); return; }
    const shot = { angle: G.angle, power, spinX: (G.spin || {}).x || 0, spinY: (G.spin || {}).y || 0 };
    resetPull();
    activePointerId = null;
    fireShot(shot, 'player');
  }
  function beginPoolPointer(e) {
    if (!G || G.rs.turn !== 'player') return;
    activePointerId = e.pointerId;
    if (cv.setPointerCapture) cv.setPointerCapture(e.pointerId);
    if (G.phase === 'ball-in-hand') {
      dragCue(e);
      return;
    }
    if (G.phase === 'aim') {
      updateAim(e);
      G.phase = 'pull';
      G.pullStart = pointFor(e);
      G.pullBack = 0;
      updatePowerBar(0);
    }
  }
  function movePoolPointer(e) {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    if (G && G.phase === 'aim') updateAim(e);
    else if (G && G.phase === 'pull') updatePull(e);
    else if (G && G.phase === 'ball-in-hand') dragCue(e);
  }
  function endPoolPointer(e) {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    if (G && G.phase === 'pull') finishPull();
    else if (G && G.phase === 'ball-in-hand') dropCue(e);
    if (cv.releasePointerCapture && cv.hasPointerCapture && cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
    activePointerId = null;
  }
  function cancelPoolPointer(e) {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    if (G && G.phase === 'pull') { G.phase = 'aim'; resetPull(); updatePowerBar(0); }
    if (cv.releasePointerCapture && cv.hasPointerCapture && cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
    activePointerId = null;
  }
  cv.addEventListener('pointerdown', beginPoolPointer);
  cv.addEventListener('pointermove', movePoolPointer);
  cv.addEventListener('pointerup', endPoolPointer);
  cv.addEventListener('pointercancel', cancelPoolPointer);
  cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && activePointerId === null && G && G.phase === 'aim') updateAim(e); });
  /* Older browsers without Pointer Events still receive the equivalent mouse gestures. */
  function legacyPointer(e) {
    return {
      clientX: e.clientX,
      clientY: e.clientY,
      pointerId: 1,
      pointerType: 'mouse',
      buttons: e.buttons || 1,
    };
  }
  function beginLegacyMouse(e) { if (window.PointerEvent) return; beginPoolPointer(legacyPointer(e)); }
  function moveLegacyMouse(e) { if (window.PointerEvent) return; movePoolPointer(legacyPointer(e)); }
  function endLegacyMouse(e) { if (window.PointerEvent) return; endPoolPointer(legacyPointer(e)); }
  cv.addEventListener('mousedown', beginLegacyMouse);
  cv.addEventListener('mousemove', moveLegacyMouse);
  window.addEventListener('mouseup', endLegacyMouse);

  function removePoolPointerListeners() {
    /* Pointer listeners are installed once; remove only the active free-ball handlers and release capture. */
    activePointerId = null;
    cv.removeEventListener('mousemove', dragCue);
    cv.removeEventListener('mouseup', dropCue);
  }

  function updatePowerBar(p) {
    $('pool-power-fill').style.width = (p * 100).toFixed(0) + '%';
    $('pool-power-num').textContent = (p * 100).toFixed(0) + '%';
  }

  /* ---------- 出杆播放 ---------- */
  function fireShot(shot, who) {
    G.phase = 'rolling';
    const r = P.simulate(G.state, shot);
    G.lastSim = r;                    // Task 12 用来判定流转
    const owner = G;                  // 本杆归属的对局实例：播放/结算只对原对局生效（新一局按钮中途重入不串局）
    playFrames(r.frames, owner, () => {
      syncFromSim(r);                 // 用 simulate 末帧覆盖 G.state（simulate 深拷贝隔离了入参）
      G.phase = 'aim';
      G.power = 0; updatePowerBar(0);   // 力度条复位，防下一杆误用残留力度
      G.onShotDone && G.onShotDone(r.events, who);   // Task 12 接规则引擎
    });
  }

  function playFrames(frames, owner, done) {
    let i = 0;
    let sawPotted = false;
    const timer = setInterval(() => {
      if (G !== owner) { clearInterval(timer); return; }
      const f = frames[i++];
      if (!f) { clearInterval(timer); done(); return; }
      G.state.cue.x = f.cue.x; G.state.cue.y = f.cue.y;
      G.state.cue.potted = !!f.cue.potted;
      for (const fb of f.balls) {
        const b = G.state.balls.find(x => x.id === fb.id);
        if (!b) continue;
        b.potted = !!fb.potted;
        if (!b.potted) { b.x = fb.x; b.y = fb.y; }
      }
      if (!sawPotted && (G.state.cue.potted || G.state.balls.some(b => b.potted))) {
        sawPotted = true;
        // 入袋后只保留短暂收尾，避免把已看见的进袋拖成整段长动画。
        i = Math.max(i, frames.length - 12);
      }
    }, 25);
  }

  /* syncFromSim：simulate 末帧快照只含 id/x/y（无 potted 字段）→
   * 按 r.events.potted（数组）+ cueBallPotted 标记 G.state 对应球 potted=true（含母球），
   * 末帧坐标只同步未入袋的球 */
  function syncFromSim(r) {
    const last = r.frames[r.frames.length - 1];
    G.state.cue.x = last.cue.x; G.state.cue.y = last.cue.y;
    if (r.events.cueBallPotted) G.state.cue.potted = true;
    for (const fb of last.balls) {
      const b = G.state.balls.find(x => x.id === fb.id);
      if (!b) continue;
      if (r.events.potted.includes(fb.id)) b.potted = true;
      else { b.x = fb.x; b.y = fb.y; }
    }
  }

  /* ---------- 回合流转（Task 12）：击球动画播完 → 规则引擎判定 → 连击/换人/自由球/结算 ---------- */
  function onShotDone(events, who) {
    const o = PR.consume(G.rs, events);
    G.rs = o.rs;
    renderStatus(o);
    if (o.outcome.gameOver) { G.phase = 'over'; showGameOver(o.rs.winner); return; }
    if (o.outcome.ballInHand) { startBallInHand(o.rs.turn); return; }
    if (o.rs.turn === 'ai') { aiTurn(); return; }
    G.phase = 'aim';   // 轮到玩家：回到瞄准态（fireShot 回调已复位力度条）
  }

  /* ---------- AI 回合：思考 800ms →（自由球先摆位）→ 选杆 → 出杆 ---------- */
  function aiTurn() {
    G.phase = 'ai-thinking';
    $('pool-status').textContent = 'AI 思考中…';
    const owner = G;
    G.aiTimer = setTimeout(async () => {           // P-3：chooseShotAsync 分片评分，AI 思考期间页面不冻结
      if (G !== owner || owner.phase !== 'ai-thinking') return;   // 离开对局/换局后旧回调作废
      if (owner.rs.ballInHand) placeCueBest();           // 先摆位再选杆（选杆读到的母球位才是出杆位）
      const shot = await PA.chooseShotAsync(owner.state, owner.rs, 'ai', owner.level);
      if (G !== owner || owner.phase !== 'ai-thinking') return;   // await 让出期间离开/换局：作废本杆
      fireShot(shot, 'ai');
    }, 800);
  }

  /* AI 自由球：母球摆到参考球朝台心方向 500mm 的可达点（与参考球同侧留出出杆角度）。
   * 出界 clamp 到 [BALL_R, 边界-BALL_R]；clamp/沿途压球则沿台心方向收缩距离重试，
   * 仍不行在台心附近螺旋找空位（台心区几乎必空，兜底保证必有落点） */
  function placeCueBest() {
    const balls = G.state.balls.filter(b => !b.potted);
    const g = G.rs.groups.ai;
    const mine = g ? balls.filter(b => (b.id <= 7 ? 'solid' : 'stripe') === g) : balls.filter(b => b.id !== 8);
    const t = (mine.length ? mine : balls)[0];   // 已清组（只剩黑八可打）等空组兜底：随便贴一台面余球
    const cx = P.TABLE_W / 2, cy = P.TABLE_H / 2;
    const dx = cx - t.x, dy = cy - t.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d;   // 参考球 → 台心单位向量
    const inBounds = (x, y) => x >= P.BALL_R && x <= P.TABLE_W - P.BALL_R && y >= P.BALL_R && y <= P.TABLE_H - P.BALL_R;
    const overlaps = (x, y) => balls.some(b => Math.hypot(b.x - x, b.y - y) < P.BALL_R * 2.05);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let spot = null;
    for (const dist of [500, 400, 300, 200, 100]) {   // 朝台心收缩重试
      const x = clamp(t.x + ux * dist, P.BALL_R, P.TABLE_W - P.BALL_R);
      const y = clamp(t.y + uy * dist, P.BALL_R, P.TABLE_H - P.BALL_R);
      if (inBounds(x, y) && !overlaps(x, y)) { spot = { x, y }; break; }
    }
    if (!spot) {   // 台心附近螺旋找空位：0/80/160/240/320mm 五圈 × 8 方位
      outer:
      for (const r of [0, 80, 160, 240, 320]) {
        for (let a = 0; a < 8; a++) {
          const x = clamp(cx + r * Math.cos(a * Math.PI / 4), P.BALL_R, P.TABLE_W - P.BALL_R);
          const y = clamp(cy + r * Math.sin(a * Math.PI / 4), P.BALL_R, P.TABLE_H - P.BALL_R);
          if (!overlaps(x, y)) { spot = { x, y }; break outer; }
        }
      }
    }
    if (!spot) spot = { x: cx, y: cy };   // 理论不可达（15 球排不下整个台面）：最后兜底放台心
    G.state.cue.x = spot.x;
    G.state.cue.y = spot.y;
    G.state.cue.potted = false;
    G.rs.ballInHand = false;   // Task 12 契约：自由球由执行方在摆放完成后重置
  }

  /* ---------- 玩家自由球：Pointer Events 按住拖动母球、松开落位 ---------- */
  function startBallInHand(who) {
    if (who === 'ai') { aiTurn(); return; }
    G.phase = 'ball-in-hand';
    G.state.cue.potted = false;
    $('pool-status').textContent = '⚠ 对方犯规，你获自由球：拖动母球到任意合法位置后击球';
  }
  function dragCue(e) {
    if (G.phase !== 'ball-in-hand') return;
    if (!(e.buttons & 1)) return;   // 按住左键才跟随（悬停不拖动，防误移动）
    const m = toLogic(e);
    G.state.cue.x = Math.max(P.BALL_R, Math.min(P.TABLE_W - P.BALL_R, m.x));
    G.state.cue.y = Math.max(P.BALL_R, Math.min(P.TABLE_H - P.BALL_R, m.y));
  }
  function dropCue(e) {
    if (G.phase !== 'ball-in-hand') return;
    /* 与其他球重叠则不放行（提示） */
    const overlap = G.state.balls.some(b => !b.potted &&
      Math.hypot(b.x - G.state.cue.x, b.y - G.state.cue.y) < P.BALL_R * 2.05);
    if (overlap) { $('pool-status').textContent = '⚠ 不能压在球上，换个位置'; return; }
    G.rs.ballInHand = false;   // 修复：玩家自由球执行完成按 pool-rules 契约由执行方重置（漏掉则 AI 回合误判自由球白得摆位）
    removePoolPointerListeners();
    G.phase = 'aim';
    $('pool-status').textContent = '自由球就位，瞄准击球';
  }

  /* 状态条：分组剩余球数 + 规则引擎消息（剩余数按 pottedBy 记账，PoolRules 已维护） */
  function renderStatus(o) {
    const rs = o.rs;
    let msg = rs.message || '';
    const g = rs.groups.player;
    if (g && rs.turn === 'player') {
      const left = 7 - rs.pottedBy.player.filter(id => (id <= 7 ? 'solid' : 'stripe') === g).length;
      msg = `你的${g === 'solid' ? '全色' : '花色'}组还剩 ${left} 颗 · ` + msg;
    }
    $('pool-status').textContent = msg;
  }

  function showGameOver(winner) {
    $('pool-status').textContent = winner === 'player' ? '🏆 你赢了！' : '💀 AI 获胜';
    /* 战绩上报（Task 13）：G.level 异常未初始化时兜底中级 3 档 */
    if (window.Stats) Stats.recordPool(Stats.currentName(), G.level || 3, winner === 'player');
    G.onGameOver && G.onGameOver(winner);
  }

  /* ---------- 击球点选择器（G.spin 在 enter 初始化对象中建 { x: 0, y: 0 }） ---------- */
  $('pool-spin-btn').addEventListener('click', () => {
    const pop = $('pool-spin-popup');
    pop.style.display = pop.style.display === 'none' ? '' : 'none';
    drawSpinDisc();
  });

  function drawSpinDisc() {
    const c = $('pool-spin-canvas'), ctx = c.getContext('2d');
    const R = 80, cx = 90, cy = 90;
    ctx.clearRect(0, 0, 180, 180);
    /* 母球盘面 */
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7);
    const grad = ctx.createRadialGradient(cx - 20, cy - 20, 10, cx, cy, R);
    grad.addColorStop(0, '#fff'); grad.addColorStop(1, '#c9c4b8');
    ctx.fillStyle = grad; ctx.fill();
    ctx.strokeStyle = '#999'; ctx.stroke();
    /* 有效击球区（半径 0.75R）与十字参考线 */
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.75, 0, 7); ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    ctx.setLineDash([]);
    /* 当前击球点标记 */
    const sx = cx + G.spin.x * R * 0.75, sy = cy - G.spin.y * R * 0.75;
    ctx.beginPath(); ctx.arc(sx, sy, 8, 0, 7); ctx.fillStyle = '#d43b2e'; ctx.fill();
  }

  $('pool-spin-canvas').addEventListener('pointerdown', e => {
    if ($('pool-spin-canvas').setPointerCapture) $('pool-spin-canvas').setPointerCapture(e.pointerId);
    setSpinFromEvent(e);
  });
  $('pool-spin-canvas').addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || e.buttons) setSpinFromEvent(e);
  });
  $('pool-spin-canvas').addEventListener('pointerup', e => {
    if ($('pool-spin-canvas').releasePointerCapture && $('pool-spin-canvas').hasPointerCapture(e.pointerId)) {
      $('pool-spin-canvas').releasePointerCapture(e.pointerId);
    }
  });
  /* Legacy mouse fallback for browsers without Pointer Events; modern browsers avoid duplicate mouse firing. */
  $('pool-spin-canvas').addEventListener('mousedown', e => { if (!window.PointerEvent) setSpinFromEvent(e); });
  $('pool-spin-canvas').addEventListener('mousemove', e => { if (!window.PointerEvent && e.buttons) setSpinFromEvent(e); });

  function setSpinFromEvent(e) {
    const r = $('pool-spin-canvas').getBoundingClientRect();
    const x = (e.clientX - r.left - 90) / (80 * 0.75);
    const y = -(e.clientY - r.top - 90) / (80 * 0.75);
    const d = Math.hypot(x, y);
    if (d > 1) { G.spin.x = x / d; G.spin.y = y / d; } else { G.spin.x = x; G.spin.y = y; }
    drawSpinDisc();
    updateSpinBtn();
  }

  function updateSpinBtn() {
    const { x, y } = G.spin;
    const names = [];
    if (y > 0.3) names.push('高杆'); else if (y < -0.3) names.push('低杆');
    if (x > 0.3) names.push('右塞'); else if (x < -0.3) names.push('左塞');
    $('pool-spin-btn').textContent = names.length ? `🎯 ${names.join('·')}` : '🎯 击球点：居中';
  }

  /* ---------- 渲染循环 ---------- */
  let rafId = 0;
  function loop() { render(); rafId = requestAnimationFrame(loop); }

  /* ---------- 响应式：窗口缩放重算画布分辨率与窄屏整体缩放 ---------- */
  function onResize() { fitCanvas(); fitPoolScale(); }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  window.PoolUI = { enter, leave, _g: () => G };   // _g：测试钩子（headless 冒烟读取 G / 直调 G.onShotDone）
})();

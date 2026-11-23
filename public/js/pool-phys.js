/* pool-phys.js — 桌球物理引擎（浏览器 / Node 通用，无 DOM 依赖）
 * 坐标：mm，x ∈ [0,2850] 左→右，y ∈ [0,1580] 上→下
 * 球 id：1-7 全色 solid、8 黑八、9-15 花色 stripe、0 母球（cue 单独存）
 */
(function (root, factory) {
  if (typeof module !== 'undefined') module.exports = factory();
  else root.PoolPhys = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const TABLE_W = 2850, TABLE_H = 1580;
  const BALL_R = 28.575;            // 球半径（57.15 直径）
  const DT = 1 / 120;               // 固定时间步
  const FRICTION = 900;             // 滚动摩擦减速度 mm/s²
  const STOP_V = 1;                 // 静止阈值 mm/s
  const V_MAX = 5000;               // 100% 力度初速

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* ---------- 摆球（黑八三角架 + 微抖） ---------- */
  function rackBalls() {
    // 置球点在右侧 3/4 台长，架体以其为中心（第 3 排正中恰在置球点）；母球在左侧 1/4 台长
    const footX = TABLE_W * 0.75, midY = TABLE_H / 2;
    const rowGap = BALL_R * Math.sqrt(3);   // 相邻行 x 间距 = 2R·√3/2（等边三角排布，球两两相切）
    // 15 个格位：r=0..4 每排 r+1 颗，顶点朝左（朝母球），底排靠右库
    const slots = [];
    for (let r = 0; r < 5; r++)
      for (let c = 0; c <= r; c++)
        slots.push({ x: footX + (r - 2) * rowGap, y: midY + (c - r / 2) * BALL_R * 2 });
    const EIGHT_SLOT = 4;      // r=2、c=1：第 3 排中央（格位 1+2+1）
    const lastRowStart = 10;   // 底排首格 = 1+2+3+4，底排共 5 颗
    // 8 号固定中央；底排两端一全色一花色、中间三颗含 1-2 颗全色（底排合计 2-3 全色）；其余球随机填入
    const solids = shuffle([1, 2, 3, 4, 5, 6, 7]);
    const stripes = shuffle([9, 10, 11, 12, 13, 14, 15]);
    const slotIds = new Array(15).fill(0);
    slotIds[EIGHT_SLOT] = 8;
    const solidOnLeft = Math.random() < 0.5;
    slotIds[lastRowStart] = solidOnLeft ? solids.pop() : stripes.pop();
    slotIds[lastRowStart + 4] = solidOnLeft ? stripes.pop() : solids.pop();
    const midBack = [];
    const nSolidMid = 1 + (Math.random() < 0.5 ? 1 : 0);
    for (let i = 0; i < nSolidMid; i++) midBack.push(solids.pop());
    for (let i = 0; i < 3 - nSolidMid; i++) midBack.push(stripes.pop());
    shuffle(midBack);
    for (let i = 0; i < 3; i++) slotIds[lastRowStart + 1 + i] = midBack[i];
    const rest = shuffle(solids.concat(stripes));
    for (let i = 0, k = 0; i < 15; i++) if (slotIds[i] === 0) slotIds[i] = rest[k++];
    // 微抖：整体平移 ±1mm——保持架内球两两相切（逐球抖动会造成初始重叠），测试容差 6mm 已覆盖
    const jx = Math.random() * 2 - 1, jy = Math.random() * 2 - 1;
    const balls = slotIds.map((id, i) => ({
      id,
      x: slots[i].x + jx,
      y: slots[i].y + jy,
      vx: 0, vy: 0, sleeping: true,
      spinX: 0, spinY: 0,               // 旋转占位（Task 4 启用）
    }));
    // 母球 id=0（袋口事件/规则引擎用）；_events 为本杆事件收集器（beginShot 重置）
    return { cue: { id: 0, x: TABLE_W * 0.25, y: TABLE_H / 2, vx: 0, vy: 0, sleeping: true, spinX: 0, spinY: 0 }, balls, _events: [] };
  }

  /* ---------- 库边与袋口 ---------- */
  const RAIL_E = 0.75;   // 库边恢复系数
  /* 袋口捕获圆：四角 r=80，中袋 r=70；角袋心在台角内缩 60mm，中袋心在长边中线上 */
  const POCKETS = [
    { x: 60,               y: 60,    r: 80 }, { x: TABLE_W / 2, y: 0,   r: 70 }, { x: TABLE_W - 60, y: 60, r: 80 },
    { x: 60,               y: TABLE_H - 60, r: 80 }, { x: TABLE_W / 2, y: TABLE_H, r: 70 }, { x: TABLE_W - 60, y: TABLE_H - 60, r: 80 },
  ];
  /* 库边线段：上下各两段（被中袋打断），左右各一段；内缩 BALL_R（球心活动范围） */
  const IN = BALL_R;
  const CUSHIONS = [
    { x1: IN,              y1: IN,            x2: TABLE_W / 2 - 70, y2: IN },             // 上左
    { x1: TABLE_W / 2 + 70, y1: IN,           x2: TABLE_W - IN,     y2: IN },             // 上右
    { x1: IN,              y1: TABLE_H - IN,  x2: TABLE_W / 2 - 70, y2: TABLE_H - IN },   // 下左
    { x1: TABLE_W / 2 + 70, y1: TABLE_H - IN, x2: TABLE_W - IN,     y2: TABLE_H - IN },   // 下右
    { x1: IN,              y1: IN,            x2: IN,               y2: TABLE_H - IN },   // 左
    { x1: TABLE_W - IN,    y1: IN,            x2: TABLE_W - IN,     y2: TABLE_H - IN },   // 右
  ];

  /* 击球前重置事件收集器 */
  function beginShot(state) { state._events = []; }

  /* 球-线段碰撞：距离小于 R 且朝线段运动 → 反射（仅法向分量 × -RAIL_E） */
  function railCollide(state, b) {
    if (b.potted) return;
    for (const p of POCKETS) {                        // 袋口优先：球心进捕获圆即入袋
      if (Math.hypot(b.x - p.x, b.y - p.y) < p.r) {
        b.potted = true; b.vx = 0; b.vy = 0; b.sleeping = true;
        state._events.push({ type: 'pot', id: b.id });
        return;
      }
    }
    for (const c of CUSHIONS) {
      // 点到线段最近点
      const wx = c.x2 - c.x1, wy = c.y2 - c.y1;
      const L2 = wx * wx + wy * wy;
      let t = ((b.x - c.x1) * wx + (b.y - c.y1) * wy) / L2;
      t = Math.max(0, Math.min(1, t));
      const px = c.x1 + t * wx, py = c.y1 + t * wy;
      const dx = b.x - px, dy = b.y - py;
      const d = Math.hypot(dx, dy);
      if (d < BALL_R && d > 1e-9) {
        let nx = dx / d, ny = dy / d;                 // 内法向（指向球）
        // 高速球一个时间步可跨过库边线，跨线后「指向球」的法向翻向台外、vn>0 会漏反
        // （实测 V_MAX 直射右库飞到 x≈14310 出台）。法向背离台心时翻回内法向，保证任何速度都弹回台内
        if (nx * (TABLE_W / 2 - px) + ny * (TABLE_H / 2 - py) < 0) { nx = -nx; ny = -ny; }
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {                                 // 朝库运动才反射
          b.x = px + nx * BALL_R; b.y = py + ny * BALL_R;   // 推出嵌入
          b.vx -= (1 + RAIL_E) * vn * nx;
          b.vy -= (1 + RAIL_E) * vn * ny;
          // 左右塞：反弹瞬间把旋转折算为出射角偏移（出射角 += spinX·0.5 弧度，brief 参考代码）
          if (b.id === 0 && b.spinX) {
            const ang = Math.atan2(b.vy, b.vx) + b.spinX * 0.5;
            const sp = Math.hypot(b.vx, b.vy);
            b.vx = Math.cos(ang) * sp; b.vy = Math.sin(ang) * sp;
          }
          state._events.push({ type: 'rail', id: b.id });
        }
      }
    }
  }

  /* ---------- 球-球碰撞（解析解 + 步内扫掠推进） ---------- */
  const E = 0.95;   // 球-球恢复系数
  const SPIN_DECAY = 0.6;        // 每秒旋转保留率
  const SPIN_FOLLOW = 0.55;      // 高/低杆碰后折算比例（调参入口）

  function resolvePair(state, a, b) {
    // 兼容旧两参直调 resolvePair(a, b)：无 state 时只做冲量解析，不记首触、不做旋转折算
    if (b === undefined) { b = a; a = state; state = null; }
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1e-9;
    const nx = dx / d, ny = dy / d;                 // 连心线单位法向（a→b）
    const rvx = b.vx - a.vx, rvy = b.vy - a.vy;     // 相对速度
    const vn = rvx * nx + rvy * ny;                 // 接近速度（负=靠近）
    if (vn >= 0) return false;                      // 正在分离，不处理
    const prevAx = a.vx, prevAy = a.vy;             // 碰前速度（冲量施加前先存，旋转折算取方向用）
    const prevBx = b.vx, prevBy = b.vy;
    const j = -(1 + E) * vn / 2;                    // 等质量冲量
    a.vx -= j * nx; a.vy -= j * ny;
    b.vx += j * nx; b.vy += j * ny;
    const cueIsA = a.id === 0, cueIsB = b.id === 0; // 母球在哪一方（目标球滚过来撞静止母球时母球可能是 b）
    if (state && (cueIsA || cueIsB)) {
      if (!state._events.some(e => e.type === 'firstHit'))    // 本杆首触只记一次
        state._events.push({ type: 'firstHit', id: cueIsA ? b.id : a.id });
      const cue = cueIsA ? a : b;
      if (cue.spinY) {
        // 高/低杆碰后折算（无 clamp 版本）：fwd 以母球碰前速度为基准（SF=0.55 下正碰后高杆 ≈+0.44v、
        // 低杆 ≈-0.415v），fwd>0 沿碰前方向前补=高杆，fwd<0 沿碰前方向后拉=低杆
        const pvx = cueIsA ? prevAx : prevBx, pvy = cueIsA ? prevAy : prevBy;
        const pl = Math.hypot(pvx, pvy) || 1;
        const s0 = Math.hypot(cue.vx, cue.vy);        // 冲量施加后、折算前的速度
        const fwd = cue.spinY * SPIN_FOLLOW * pl;
        cue.vx += (pvx / pl) * fwd;
        cue.vy += (pvy / pl) * fwd;
        // 总速度防护（Task 4 裁决3）：折算不许把母球加速到超过碰前速度模长——旋转无界正反馈会爆炸
        // （实测 SF=3 时母球反超目标球反复再碰，速度几何级升至 5.4M mm/s 撞 12s 上限）。
        // 下限取 max(pl, s0)：母球作为被撞方时冲量赋予的速度可超过自身碰前模长（静止被滚入），
        // 只封「折算加成」不没收冲量结果，否则残旋母球被撞会被缩没冻结
        const cap = Math.max(pl, s0);
        const nv = Math.hypot(cue.vx, cue.vy);
        if (nv > cap) { const k = cap / nv; cue.vx *= k; cue.vy *= k; }
      }
    }
    return true;
  }

  /* 步内扫掠：两球在本 dt 内是否相撞，返回 [0..dt] 内最早碰撞时刻（秒） */
  function sweep(a, b, dt) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
    const r = BALL_R * 2;
    const A = rvx * rvx + rvy * rvy;
    if (A < 1e-12) return Infinity;
    const B = 2 * (dx * rvx + dy * rvy);
    const C = dx * dx + dy * dy - r * r;
    if (C < 0) return B < 0 ? 0 : Infinity;         // 已重叠：接近中(B=2|d|·vn<0)立即处理，分离中忽略——接触距浮点舍入出的 C<0 不许空转
    const disc = B * B - 4 * A * C;
    if (disc < 0 || B >= 0) return Infinity;        // 不相交或正在分离
    const t = (-B - Math.sqrt(disc)) / (2 * A);
    return (t >= 0 && t <= dt) ? t : Infinity;
  }

  function step(state, dt) {
    const balls = [state.cue, ...state.balls];
    let remain = dt, guard = 0;
    while (remain > 1e-9 && guard++ < 8) {
      // 找最早碰撞
      let tMin = Infinity, pair = null;
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        const aStill = a.vx === 0 && a.vy === 0;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (a.potted || b.potted) continue;           // 入袋球已离台（brief：从台面移除），不参与碰撞
          if (aStill && b.vx === 0 && b.vy === 0) continue;   // 双方均静止才跳过；只跳外层会漏检「运动球撞静止球」
          const t = sweep(a, b, remain);
          if (t < tMin) { tMin = t; pair = [a, b]; }
        }
      }
      if (!pair) {                                  // 无碰撞：整体推进
        for (const b of balls) integrate(b, remain);
        for (const b of balls) if (b.vx !== 0 || b.vy !== 0) railCollide(state, b);   // 运动球查库边/袋口
        remain = 0;
      } else {                                      // 推进到碰撞点，解析解，继续
        for (const b of balls) integrate(b, tMin);
        resolvePair(state, pair[0], pair[1]);
        for (const b of balls) if (b.vx !== 0 || b.vy !== 0) railCollide(state, b);   // 撞后新方向立刻查库
        remain -= tMin;
      }
    }
    if (remain > 1e-9) {                            // 极端连环碰撞超过 8 次子步进：剩余时间并成一次推进
      for (const b of balls) integrate(b, remain);
      for (const b of balls) if (b.vx !== 0 || b.vy !== 0) railCollide(state, b);
    }
    // 摩擦 + 静止（沿用 Task 1 逻辑，抽出 applyFriction）
    for (const b of balls) applyFriction(b, dt);
  }

  function integrate(b, t) { b.x += b.vx * t; b.y += b.vy * t; }

  function applyFriction(b, dt) {
    const v = Math.hypot(b.vx, b.vy);
    if (v <= STOP_V) { b.vx = 0; b.vy = 0; b.sleeping = true; return; }
    const nv = Math.max(0, v - FRICTION * dt);
    const k = nv / v;
    b.vx *= k; b.vy *= k;
    b.sleeping = false;
  }

  function allStopped(state) {
    const balls = [state.cue, ...state.balls];
    return balls.every(b => b.vx === 0 && b.vy === 0);
  }

  /* ---------- simulate：spec 4.6 纯函数接口（黑八场景模拟副本隔离，供 UI 播帧 / AI 前向模拟复用） ---------- */

  /* simulate：深拷贝 → 施加初速与旋转 → 复用 step 循环推进至全停 → 抽帧 + 汇总事件 */
  function simulate(state, shot, maxSteps) {
    const st = cloneState(state);
    beginShot(st);
    const v = shot.power * V_MAX;
    st.cue.vx = Math.cos(shot.angle) * v;
    st.cue.vy = Math.sin(shot.angle) * v;
    st.cue.sleeping = false;
    st.cue.spinX = shot.spinX || 0;
    st.cue.spinY = shot.spinY || 0;
    const frames = [];
    let frameTick = 0;
    let hitFrame = null, hitSeen = false;        // hitFrame：firstHit 发生后 push 的首个快照帧（Task 4 裁决1）
    const FRAME_EVERY = 3;                       // 每 3 个物理步记录一帧（40fps 插值源）
    const stepBudget = maxSteps || 120 * 12;     // 默认 1440 步（12s 上限）不变；AI 评分场景可传短预算早停（P-3）
    for (let i = 0; i < stepBudget && !allStopped(st); i++) {
      // 旋转每步衰减：0.6^(DT) → 每秒保留 SPIN_DECAY
      const decay = Math.pow(SPIN_DECAY, DT);
      st.cue.spinX *= decay; st.cue.spinY *= decay;
      step(st, DT);
      if (!hitSeen && st._events.some(e => e.type === 'firstHit')) hitSeen = true;   // 本步内发生首触
      if (++frameTick % FRAME_EVERY === 0) {
        const f = snapshot(st);
        frames.push(f);
        if (hitSeen && !hitFrame) hitFrame = f;
      }
    }
    const fin = snapshot(st);
    frames.push(fin);                            // 末帧 = 全停终局（UI syncFromSim / AI 走位评估用）
    if (hitSeen && !hitFrame) hitFrame = fin;    // 首触发生在收尾（其后无周期帧）：末帧兜底
    // 汇总 spec 4.6 事件（Task 3 裁决形态：potted 是球对象 flag，事件为 {type:'pot', id}）
    const potted = st._events.filter(e => e.type === 'pot' && e.id !== 0).map(e => e.id);
    const cuePot = st._events.some(e => e.type === 'pot' && e.id === 0);
    const fh = st._events.find(e => e.type === 'firstHit');
    const rail = st._events.some(e => e.type === 'rail');
    return { frames, hitFrame, events: {
      firstHit: fh ? fh.id : null,
      potted, cueBallPotted: cuePot, railContact: rail,
    }};
  }

  /* 深拷贝：球对象展开即含 potted flag；_events 归零（本杆事件从 simulate 内重新收集） */
  function cloneState(s) {
    const st = {
      cue: { ...s.cue },
      balls: s.balls.map(b => ({ ...b })),
      _events: [],
    };
    if (st.cue.id === undefined) st.cue.id = 0;   // 防御（Task 4 裁决4）：外部构造的 cue 可能缺 id
                                                  // （如 Task 10 测试字面量），缺 id 会让首触检测永不命中
    return st;
  }

  function snapshot(s) {
    // cue 和目标球都保留 potted 状态，让 UI 能在播放中即时隐藏入袋球
    return { cue: { x: s.cue.x, y: s.cue.y, vx: s.cue.vx, vy: s.cue.vy, potted: !!s.cue.potted },
             balls: s.balls.map(b => ({ id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, potted: !!b.potted })) };
  }

  return { TABLE_W, TABLE_H, BALL_R, DT, FRICTION, STOP_V, V_MAX,
           rackBalls, step, allStopped, resolvePair, simulate,
           CUSHIONS, POCKETS, beginShot, railCollide };
});

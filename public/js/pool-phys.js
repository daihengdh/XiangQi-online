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
    return { cue: { x: TABLE_W * 0.25, y: TABLE_H / 2, vx: 0, vy: 0, sleeping: true, spinX: 0, spinY: 0 }, balls };
  }

  /* ---------- 球-球碰撞（解析解 + 步内扫掠推进） ---------- */
  const E = 0.95;   // 球-球恢复系数

  function resolvePair(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1e-9;
    const nx = dx / d, ny = dy / d;                 // 连心线单位法向（a→b）
    const rvx = b.vx - a.vx, rvy = b.vy - a.vy;     // 相对速度
    const vn = rvx * nx + rvy * ny;                 // 接近速度（负=靠近）
    if (vn >= 0) return false;                      // 正在分离，不处理
    const j = -(1 + E) * vn / 2;                    // 等质量冲量
    a.vx -= j * nx; a.vy -= j * ny;
    b.vx += j * nx; b.vy += j * ny;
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
          if (aStill && b.vx === 0 && b.vy === 0) continue;   // 双方均静止才跳过；只跳外层会漏检「运动球撞静止球」
          const t = sweep(a, b, remain);
          if (t < tMin) { tMin = t; pair = [a, b]; }
        }
      }
      if (!pair) {                                  // 无碰撞：整体推进
        for (const b of balls) integrate(b, remain);
        remain = 0;
      } else {                                      // 推进到碰撞点，解析解，继续
        for (const b of balls) integrate(b, tMin);
        resolvePair(pair[0], pair[1]);
        remain -= tMin;
      }
    }
    if (remain > 1e-9) {                            // 极端连环碰撞超过 8 次子步进：剩余时间并成一次推进
      for (const b of balls) integrate(b, remain);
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

  return { TABLE_W, TABLE_H, BALL_R, DT, FRICTION, STOP_V, V_MAX,
           rackBalls, step, allStopped, resolvePair };
});

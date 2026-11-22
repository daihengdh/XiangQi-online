/* test/test-pool-phys.js — 桌球物理引擎单元测试：node test/test-pool-phys.js */
'use strict';
const P = require('../public/js/pool-phys.js');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('  ✗ FAIL: ' + msg); }
}
function near(a, b, tol, msg) { assert(Math.abs(a - b) <= tol, `${msg}（期望≈${b}±${tol}，实际 ${a}）`); }

/* ---------- 1. 摆球 ---------- */
{
  const s = P.rackBalls();
  assert(s.cue && s.cue.x < P.TABLE_W / 2, '母球在左半台');
  assert(s.balls.length === 15, '15 颗目标球');
  const eight = s.balls.find(b => b.id === 8);
  near(eight.x, P.TABLE_W * 0.75, 6, '8 号在第三排中央 x（3/4 台长处）');
  near(eight.y, P.TABLE_H / 2, 6, '8 号在纵向中线');
  const solids = s.balls.filter(b => b.id >= 1 && b.id <= 7);
  const stripes = s.balls.filter(b => b.id >= 9 && b.id <= 15);
  assert(solids.length === 7 && stripes.length === 7, '全色 7 颗 / 花色 7 颗');
  /* 最后一排（x 最大的一行）两个底角必一全色一花色 */
  const backRow = s.balls.filter(b => b.x > P.TABLE_W * 0.75 + 90);
  assert(backRow.length === 5, '最后一排 5 颗');
  const ids = backRow.map(b => (b.id <= 7 || b.id === 8) ? 's' : 't').sort().join('');
  assert(ids === 'ssttt' || ids === 'ssstt', '底角一全色一花色（8 号也在该排）');
  /* 球间距不小于直径（无重叠） */
  for (let i = 0; i < s.balls.length; i++)
    for (let j = i + 1; j < s.balls.length; j++) {
      const a = s.balls[i], b = s.balls[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      assert(d >= P.BALL_R * 2 - 0.01, `球 ${a.id} 与 ${b.id} 不重叠（间距 ${d.toFixed(2)}）`);
    }
}

/* ---------- 2. 摩擦运动与静止 ---------- */
{
  const s = P.rackBalls();
  s.balls = [{ id: 1, x: 800, y: 800, vx: 1000, vy: 0 }];
  for (let i = 0; i < 60; i++) P.step(s, 1 / 120);          // 0.5 秒
  const v = Math.hypot(s.balls[0].vx, s.balls[0].vy);
  assert(v > 0 && v < 1000, '摩擦使速度衰减（0.5s 后 ' + v.toFixed(0) + ' mm/s）');
  near(s.balls[0].y, 800, 0.001, '直线运动不偏移 y');
  assert(s.balls[0].x > 800, '沿 +x 前进');
  for (let i = 0; i < 60 * 20; i++) { P.step(s, 1 / 120); if (P.allStopped(s)) break; }
  assert(P.allStopped(s), '20 秒内必然停稳');
  assert(Math.hypot(s.balls[0].vx, s.balls[0].vy) === 0, '停稳后速度归零');
}

/* ---------- 3. 球-球碰撞 ---------- */
{
  const a = { id: 0, x: 1000, y: 800, vx: 500, vy: 0, sleeping: false, spinX: 0, spinY: 0 };
  const b = { id: 1, x: 1200, y: 800, vx: 0, vy: 0, sleeping: true,  spinX: 0, spinY: 0 };
  P.resolvePair(a, b);   // 对心正碰
  /* 对心碰撞：等质量冲量，恢复系数 0.95 → a 保留 (1-e)/2·v0 = 12.5、b 获得 (1+e)/2·v0 = 487.5（分离速度 475 = 0.95·v0）
   * 注：brief 原稿期望 25/475 对应 e=0.9，与其 E=0.95 参考代码矛盾，实测后按参考代码修正期望值 */
  near(a.vx, 12.5, 2, '对心正碰后 a 法向速度≈0.025 倍');
  near(b.vx, 487.5, 2, '对心正碰后 b 获得≈0.975 倍');
  near(a.vy, 0, 0.001, 'a 无切向分量');
  near(b.vy, 0, 0.001, 'b 无切向分量');
}
{
  /* 非对心：b 在斜上方，碰后 a 保留切向（y 方向）分量 */
  const a = { id: 0, x: 1000, y: 800, vx: 500, vy: 0, sleeping: false, spinX: 0, spinY: 0 };
  const b = { id: 1, x: 1150, y: 750, vx: 0, vy: 0, sleeping: true, spinX: 0, spinY: 0 };
  P.resolvePair(a, b);
  assert(a.vy !== 0 || a.vx < 500, '非对心碰后 a 速度分解');
}
{
  /* 扫掠：拉满力度两球相对，一个时间步内不穿透 */
  const s = P.rackBalls();
  s.cue.x = 1000; s.cue.y = 800; s.cue.vx = P.V_MAX; s.cue.vy = 0; s.cue.sleeping = false;
  s.balls = [{ id: 1, x: 1800, y: 800, vx: -P.V_MAX, vy: 0, sleeping: false, spinX: 0, spinY: 0 }];
  for (let i = 0; i < 120; i++) P.step(s, P.DT);
  const cue = s.cue, one = s.balls[0];
  const d = Math.hypot(cue.x - one.x, cue.y - one.y);
  assert(d >= P.BALL_R * 2 - 0.01, `高速对冲不穿透（间距 ${d.toFixed(2)} ≥ ${P.BALL_R * 2}）`);
}

console.log(`\npool-phys: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

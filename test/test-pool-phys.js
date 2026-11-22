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

console.log(`\npool-phys: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

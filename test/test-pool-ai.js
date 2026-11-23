/* test/test-pool-ai.js — 桌球 AI 单元测试：node test/test-pool-ai.js */
'use strict';
const P = require('../public/js/pool-phys.js');
const A = require('../public/js/pool-ai.js');
const R = require('../public/js/pool-rules.js');

let passed = 0, failed = 0;
function assert(cond, msg) { if (cond) { passed++; } else { failed++; console.error('  ✗ FAIL: ' + msg); } }
function near(a, b, tol, msg) { assert(Math.abs(a - b) <= tol, `${msg}（期望≈${b}±${tol}，实际 ${a}）`); }

/* ---------- 1. 幽灵球瞄准 ---------- */
{
  /* 母球 (500,790) 目标球 (1500,790) 角袋 (2850-60, 60)：三点共线时瞄准角≈atan2。
     注：brief 原母球坐标 (500,790) 与目标/角袋并不共线（实为约 31° 切球，瞄准角应指向幽灵球心、
     与 expect 差约 0.54rad）；为使「三点共线」前提与 expect（目标球→袋口方向）同时成立，
     把母球放到 pocket→target 延长线上（x=500 处 y = 790 + 730/1290*1000 ≈ 1355.89）。 */
  const pocket = { x: P.TABLE_W - 60, y: 60, r: 80 };
  const cueY = P.TABLE_H / 2 + (P.TABLE_H / 2 - 60) * 1000 / (P.TABLE_W - 60 - 1500);
  const a = A.aimAt({ x: 500, y: cueY }, { x: 1500, y: P.TABLE_H / 2 }, pocket);
  const expect = Math.atan2(60 - P.TABLE_H / 2, P.TABLE_W - 60 - 1500);
  near(a.angle, expect, 0.02, '幽灵球瞄准角指向幽灵球心');
}

/* ---------- 2. 通道检测 ---------- */
{
  const balls = [{ id: 1, x: 1500, y: 790, vx: 0, vy: 0 }, { id: 2, x: 1100, y: 790, vx: 0, vy: 0 }];
  const clear1 = A.clearPath({ x: 500, y: 790 }, { x: 1500, y: 790 }, balls, [1]);
  assert(clear1 === false, '通道上有 2 号球挡路 → false');
  const clear2 = A.clearPath({ x: 500, y: 790 }, { x: 1400, y: 790 }, balls, [1, 2]);
  assert(clear2 === true, '忽略挡路球后通道畅通 → true');
}

/* ---------- 3. 候选枚举 ---------- */
{
  const state = P.rackBalls();
  const rs = { phase: 'grouping', groups: { player: null, ai: null }, pottedBy: { player: [], ai: [] } };
  const cands = A.enumerate(state, rs, 'player');
  assert(cands.length > 0, '能枚举出候选杆');
  assert(cands.length <= 60, '候选上限 60（防 UI 阻塞）');
  assert(cands.every(c => typeof c.angle === 'number' && c.power > 0 && c.power <= 1), '候选参数齐备');
  for (let i = 1; i < cands.length; i++) assert(cands[i].dist >= cands[i - 1].dist, '候选按 dist 升序（P-3 预筛前提）');
}

/* ---------- 4. 评分选杆：简单直球局面能选出进球杆 ---------- */
{
  /* 母球、5 号球、右上角袋接近共线 */
  const state = P.rackBalls();
  state.cue = { x: 500, y: 790, vx: 0, vy: 0, sleeping: true, id: 0 };
  state.balls = [{ id: 5, x: 1800, y: 620, vx: 0, vy: 0, sleeping: true }];
  const rs = { phase: 'grouping', groups: { player: 'solid', ai: 'stripe' }, pottedBy: { player: [], ai: [] } };
  const shot = A.chooseShot(state, rs, 'player', 5);
  assert(shot && typeof shot.angle === 'number', '大师档能选出候选杆');
}
/* ---------- 4b. 中高级候选包含旋转变体 ---------- */
{
  const state = P.rackBalls();
  state.cue = { x: 500, y: 790, vx: 0, vy: 0, sleeping: true, id: 0 };
  state.balls = [{ id: 5, x: 1800, y: 620, vx: 0, vy: 0, sleeping: true }];
  const rs = { phase: 'grouping', groups: { player: 'solid', ai: 'stripe' }, pottedBy: { player: [], ai: [] } };
  const cands = A.enumerate(state, rs, 'player', 3);
  assert(cands.some(c => c.spinX !== 0 || c.spinY !== 0), '中级枚举包含高低杆或左右塞变体');
}

/* ---------- 4c. 高级无清晰进球时包含安全杆 ---------- */
{
  const state = P.rackBalls();
  state.cue = { x: 500, y: 790, vx: 0, vy: 0, sleeping: true, id: 0 };
  /* 目标球与母球之间的挡球使所有袋口进攻通道失效，安全杆仍应有界地产生。 */
  state.balls = [
    { id: 5, x: 1800, y: 790, vx: 0, vy: 0, sleeping: true },
    { id: 6, x: 900, y: 790, vx: 0, vy: 0, sleeping: true },
  ];
  const rs = { phase: 'grouping', groups: { player: 'solid', ai: 'stripe' }, pottedBy: { player: [], ai: [] } };
  const cands = A.enumerate(state, rs, 'player', 4);
  assert(cands.some(c => c.safety === true), '高级枚举在无清晰进球时包含安全杆');
}

{
  /* 固定中等难度局面：直线进球，执行 N 次统计实际进球率 */
  function hitRate(level, N) {
    let hit = 0;
    for (let i = 0; i < N; i++) {
      const state = P.rackBalls();
      state.cue = { x: 500, y: 790, vx: 0, vy: 0, sleeping: true, id: 0 };
      state.balls = [{ id: 5, x: 1800, y: 620, vx: 0, vy: 0, sleeping: true }];
      const shot = A.chooseShot(state, { phase: 'grouping', groups: { player: 'solid', ai: 'stripe' }, pottedBy: { player: [], ai: [] } }, 'player', level);
      const r = P.simulate(state, shot);
      if (r.events.potted.includes(5)) hit++;
    }
    return hit / N;
  }
  const N = 60;
  const rates = [1, 2, 3, 4, 5].map(lv => hitRate(lv, N));
  assert(rates[0] < rates[4], `入门(${(rates[0]*100).toFixed(0)}%) < 大师(${(rates[4]*100).toFixed(0)}%)`);
  assert(rates[3] <= rates[4] && rates[0] <= rates[2], '梯度整体单调（允许相邻档波动）');
}

/* ---------- 6. P-3 计时断言：chooseShotAsync 真实散乱局面 < 3s 完成 ---------- */
(async () => {
  /* 真实 rackBalls + 全力开球 simulate 出 15 球散乱局面（Task 14 验收 P-3 的 65s+ 冻结场景） */
  const state = P.rackBalls();
  const brk = P.simulate(state, { angle: 0, power: 0.95, spinX: 0, spinY: 0 });
  const fin = brk.frames[brk.frames.length - 1];
  state.cue.x = fin.cue.x; state.cue.y = fin.cue.y;
  for (const fb of fin.balls) {
    const b = state.balls.find(x => x.id === fb.id);
    if (b) { b.x = fb.x; b.y = fb.y; }
  }
  const scattered = state.balls.filter(b => !b.potted).length;
  const rs = R.newGame('ai');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.ai = 'solid'; rs.groups.player = 'stripe';
  const t0 = Date.now();
  const shot = await A.chooseShotAsync(state, rs, 'ai', 3);
  const dt = Date.now() - t0;
  console.log(`  · 散乱局面（${scattered} 球在台）chooseShotAsync 耗时 ${dt}ms`);
  assert(shot && typeof shot.angle === 'number' && shot.power > 0 && shot.power <= 1, 'chooseShotAsync 返回合法杆法');
  assert(dt < 3000, `散乱局面（${scattered} 球在台）chooseShotAsync 计时 ${dt}ms < 3000ms（P-3 验收线）`);
  /* 预筛生效：评分候选不超过 MAX_SCORE_CANDS（同步版同口径） */
  assert(A.MAX_SCORE_CANDS === 20, '评分候选上限 20（60 枚举 → 预筛）');

  console.log(`\npool-ai: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('  ✗ CRASH:', e); process.exit(1); });

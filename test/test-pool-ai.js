/* test/test-pool-ai.js — 桌球 AI 单元测试：node test/test-pool-ai.js */
'use strict';
const P = require('../public/js/pool-phys.js');
const A = require('../public/js/pool-ai.js');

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
}

console.log(`\npool-ai: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

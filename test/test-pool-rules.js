/* test/test-pool-rules.js — 黑八规则状态机单元测试：node test/test-pool-rules.js */
'use strict';
const R = require('../public/js/pool-rules.js');

let passed = 0, failed = 0;
function assert(cond, msg) { if (cond) { passed++; } else { failed++; console.error('  ✗ FAIL: ' + msg); } }
function eq(a, b, msg) { assert(a === b, `${msg}（期望 ${b}，实际 ${a}）`); }

/* ---------- 1. 新局 ---------- */
{
  const rs = R.newGame('player');
  eq(rs.turn, 'player', '玩家先手');
  eq(rs.phase, 'break', '开球阶段');
  eq(rs.groups.player, null, '未定组');
  eq(rs.ballInHand, false, '无自由球');
}
/* ---------- 2. 开球进球不定组 ---------- */
{
  const rs = R.newGame('player');
  let o = R.consume(rs, { firstHit: 3, potted: [3], cueBallPotted: false, railContact: true });
  eq(o.rs.groups.player, null, '开球进球不定组');
  eq(o.rs.turn, 'player', '开球进球继续击球');
  eq(o.rs.phase, 'grouping', '进入待定组阶段');
}
/* ---------- 3. 合法定组 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'grouping'; rs.breakDone = true;   // 跳过开球
  const o = R.consume(rs, { firstHit: 5, potted: [5], cueBallPotted: false, railContact: true });
  eq(o.rs.groups.player, 'solid', '打进 5 号（全色）定全色组');
  eq(o.rs.groups.ai, 'stripe', 'AI 自动分到花色组');
  eq(o.rs.turn, 'player', '进球连击');
  eq(o.rs.phase, 'playing', '进入对打阶段');
}
/* ---------- 4. 同杆同进全色+花色 → 不定组 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'grouping'; rs.breakDone = true;
  const o = R.consume(rs, { firstHit: 5, potted: [5, 12], cueBallPotted: false, railContact: true });
  eq(o.rs.groups.player, null, '两色同进不定组');
  eq(o.rs.turn, 'player', '有进球仍连击');
}
/* ---------- 5. 犯规：母球落袋 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'grouping'; rs.breakDone = true;
  const o = R.consume(rs, { firstHit: 5, potted: [5], cueBallPotted: true, railContact: true });
  eq(o.outcome.foul, true, '母球落袋判犯规');
  eq(o.rs.turn, 'ai', '换 AI');
  eq(o.rs.ballInHand, true, 'AI 获自由球');
}
/* ---------- 6. 犯规：未触任何球 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { firstHit: null, potted: [], cueBallPotted: false, railContact: true });
  eq(o.outcome.foul, true, '未触球判犯规');
  eq(o.rs.ballInHand, true, '对方获自由球');
}
/* ---------- 7. 犯规：首触对方球 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { firstHit: 12, potted: [], cueBallPotted: false, railContact: true });
  eq(o.outcome.foul, true, '首触对方花色 12 号判犯规');
}
/* ---------- 8. 未触球且未碰库也是犯规（合并进未触球类） ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { firstHit: 3, potted: [], cueBallPotted: false, railContact: false });
  eq(o.outcome.foul, false, '首触己方球、无库边接触不判犯规（spec：无库边犯规不判）');
  eq(o.rs.turn, 'ai', '没进球换对方');
}
/* ---------- 9. 提前打黑八：首触黑八判犯规 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { firstHit: 8, potted: [], cueBallPotted: false, railContact: true });
  eq(o.outcome.foul, true, '未清完组首触黑八判犯规');
}
/* ---------- 10. 提前打进黑八判负 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { firstHit: 8, potted: [8], cueBallPotted: false, railContact: true });
  eq(o.rs.phase, 'over', '对局结束');
  eq(o.rs.winner, 'ai', '提前打黑八 AI 胜（玩家负）');
}
/* ---------- 11. 清完组合法打进黑八获胜 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'black8'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { firstHit: 8, potted: [8], cueBallPotted: false, railContact: true });
  eq(o.rs.winner, 'player', '合法打进黑八获胜');
}
/* ---------- 12. 打黑八时母球同落判负 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'black8'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { firstHit: 8, potted: [8], cueBallPotted: true, railContact: true });
  eq(o.rs.winner, 'ai', '黑八+母球同落判负');
}
/* ---------- 13. 进对方球也连击但不算定组 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'grouping'; rs.breakDone = true;
  const o = R.consume(rs, { firstHit: 5, potted: [12], cueBallPotted: false, railContact: true });
  eq(o.rs.groups.player, null, '只进对方花色不定组');
  eq(o.rs.turn, 'player', '有球进袋连击（简化：不判赠球归属）');
}

console.log(`\npool-rules: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

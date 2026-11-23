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

/* ---------- 14. 赠球会计：已定组时进对方组球划归对方名下（对手清组计数不被破坏） ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  rs.pottedBy.player = [1, 2, 3, 4, 5, 6];       // 玩家差一颗清组
  rs.pottedBy.ai = [9, 10, 11, 12, 13];          // AI 已进 5 颗花色
  // 玩家打进对方花色 14、15（赠球）+ 己方最后一颗 7
  const o = R.consume(rs, { firstHit: 7, potted: [14, 15, 7], cueBallPotted: false, railContact: true });
  eq(o.rs.pottedBy.player.filter(id => id >= 1 && id <= 7).length, 7, '己方 7 颗全色记满');
  eq(o.rs.pottedBy.ai.filter(id => id >= 9 && id <= 15).length, 7, '赠球划归对方名下（AI 花色记满 7 颗）');
  eq(o.rs.phase, 'black8', '玩家清组进入打八阶段');
  eq(R.canShootBlack8(o.rs, 'ai'), true, 'AI 清组计数可达（不因赠球死局）');
}
/* ---------- 15. open table 定组迁移：定组前双方名下的异组球按新组重新划归 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'grouping'; rs.breakDone = true;
  rs.pottedBy.player = [12];                     // open table 玩家进的赠球（花色）
  rs.pottedBy.ai = [3];                          // open table AI 进的全色（玩家未来组）
  const o = R.consume(rs, { firstHit: 5, potted: [5], cueBallPotted: false, railContact: true });
  eq(o.rs.groups.player, 'solid', '定全色组');
  eq(o.rs.pottedBy.player.filter(id => id >= 1 && id <= 7).length, 2, '己方组球归位（5 + AI 期进的 3 划归玩家）');
  eq(o.rs.pottedBy.ai.filter(id => id >= 9 && id <= 15).length, 1, '定组前进的花色 12 划归 AI');
  const rs2 = o.rs;
  rs2.pottedBy.ai.push(9, 10, 11, 13, 14, 15);   // AI 再进 6 颗花色即可数满
  eq(R.canShootBlack8(rs2, 'ai'), true, 'AI 花色计数可达 7（测试 13 场景不产生死局）');
}
/* ---------- 16. 击球当杆才清组：同杆进最后己方球+黑八判负 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  rs.pottedBy.player = [1, 2, 3, 4, 5, 6];       // 击球前未清组
  const o = R.consume(rs, { firstHit: 8, potted: [7, 8], cueBallPotted: false, railContact: true });
  eq(o.rs.winner, 'ai', '同杆清最后一颗+黑八：击球前未清组判负');
  eq(o.rs.phase, 'over', '对局结束');
  eq(o.outcome.gameOver, true, 'gameOver 置位');
}
/* ---------- 17. 犯规一票否决打进黑八 ---------- */
{
  // (a) 击球前未清组，首触对方球同杆进[最后己方球, 8] → 判负
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  rs.pottedBy.player = [1, 2, 3, 4, 5, 6];
  const o = R.consume(rs, { firstHit: 12, potted: [7, 8], cueBallPotted: false, railContact: true });
  eq(o.rs.winner, 'ai', '犯规同杆清组+打八判负');
  eq(o.rs.phase, 'over', '对局结束');
  // (b) 击球前已清组，犯规中打进黑八 → 一票否决判负
  const rs2 = R.newGame('player');
  rs2.phase = 'black8'; rs2.breakDone = true;
  rs2.groups.player = 'solid'; rs2.groups.ai = 'stripe';
  rs2.pottedBy.player = [1, 2, 3, 4, 5, 6, 7];
  const o2 = R.consume(rs2, { firstHit: 12, potted: [8], cueBallPotted: false, railContact: true });
  eq(o2.rs.winner, 'ai', '已清组但犯规中打进黑八仍判负');
  eq(o2.rs.phase, 'over', '对局结束');
}
/* ---------- 18. firstHit 缺省容错：undefined 视同未触球 ---------- */
{
  const rs = R.newGame('player');
  rs.phase = 'playing'; rs.breakDone = true;
  rs.groups.player = 'solid'; rs.groups.ai = 'stripe';
  const o = R.consume(rs, { potted: [], cueBallPotted: false, railContact: true });   // 无 firstHit 字段
  eq(o.outcome.foul, true, 'firstHit undefined 视同 null 判犯规');
  eq(o.rs.message.includes('未触碰任何球'), true, '归一为「未触碰任何球」语义');
}

console.log(`\npool-rules: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

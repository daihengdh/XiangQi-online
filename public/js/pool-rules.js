/* pool-rules.js — 中式黑八规则状态机（浏览器 / Node 通用，无 DOM）
 * 消费 PoolPhys.simulate 的事件：{ firstHit, potted, cueBallPotted, railContact }
 * 球 id 约定：1-7 全色 solid、8 黑八、9-15 花色 stripe、0 母球
 */
(function (root, factory) {
  if (typeof module !== 'undefined') module.exports = factory();
  else root.PoolRules = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function newGame(firstPlayer) {
    return {
      turn: firstPlayer,                       // 'player' | 'ai'
      phase: 'break',                          // break → grouping → playing → black8 → over
      groups: { player: null, ai: null },      // null | 'solid' | 'stripe'
      pottedBy: { player: [], ai: [] },        // 双方打进袋的球记账（清组判断用）
      ballInHand: false,
      breakDone: false,
      winner: null,
      message: '',
    };
  }

  /* 球所属：'solid' | 'stripe' | 'black8' | 'cue' */
  function groupOf(rs, id) {
    if (id === 8) return 'black8';
    if (id >= 1 && id <= 7) return 'solid';
    if (id >= 9 && id <= 15) return 'stripe';
    return 'cue';
  }

  /* 该球是否 who 一方有权打：已定组看组别；未定组时任何非黑八非母球都合法 */
  function isMyBall(rs, who, id) {
    const g = rs.groups[who];
    return g ? groupOf(rs, id) === g : groupOf(rs, id) !== 'black8' && groupOf(rs, id) !== 'cue';
  }

  /* who 是否已清完己方组（可打黑八）：who 缺省取当前击球方 */
  function canShootBlack8(rs, who) {
    const w = who || rs.turn;
    const g = rs.groups[w];
    return !!g && rs.pottedBy[w].filter(id => groupOf(rs, id) === g).length >= 7;
  }

  /* consume：核心判定。深拷贝 rs 不改入参，返回 { rs, outcome } */
  function consume(rs, ev) {
    rs = JSON.parse(JSON.stringify(rs));
    const me = rs.turn, opp = me === 'player' ? 'ai' : 'player';
    const out = { nextTurn: me, continueShot: false, foul: false, ballInHand: false, gameOver: false, winner: null };
    rs.breakDone = true;
    const myGroup = rs.groups[me];

    /* 记账：本杆打进袋的球归击球方名下（进对方球也记，供连击流转；清组判断按组别过滤） */
    for (const id of ev.potted) rs.pottedBy[me].push(id);

    /* 犯规判定（spec 5.3 三类；无库边犯规不判，railContact 不参与） */
    let foul = false, foulMsg = '';
    if (ev.cueBallPotted) { foul = true; foulMsg = '母球落袋'; }
    else if (ev.firstHit === null) { foul = true; foulMsg = '未触碰任何球'; }
    else if (ev.firstHit === 8 && !canShootBlack8(rs, me)) { foul = true; foulMsg = '未清完组首触黑八'; }
    else if (ev.firstHit !== 8 && !isMyBall(rs, me, ev.firstHit)) { foul = true; foulMsg = '首触对方球'; }

    /* 黑八终局判定（优先于普通犯规流转，spec 5.4）：合法 = 已清组（或本局已进入 black8 阶段且清组的是对方以外的人） */
    if (ev.potted.includes(8)) {
      const canShoot = canShootBlack8(rs, me) || (rs.phase === 'black8' && !canShootBlack8(rs, opp));
      rs.phase = 'over';
      rs.ballInHand = false;
      if (ev.cueBallPotted) { rs.winner = opp; out.winner = opp; rs.message = '击打黑八时母球同落，判负'; }
      else if (!canShoot) { rs.winner = opp; out.winner = opp; rs.message = '提前打进黑八，判负'; }
      else { rs.winner = me; out.winner = me; rs.message = '黑八落袋，获胜'; }
      out.gameOver = true;
      return { rs, outcome: out };
    }

    /* 定组（spec 5.2）：非 break 阶段、未定组、无犯规、进的球只含一色且与首触同类——
     * 首触异类球落袋视为进对方球（赠球），连击但不定组 */
    if (!myGroup && rs.phase !== 'break' && ev.potted.length > 0 && !foul) {
      const solids = ev.potted.filter(id => id >= 1 && id <= 7).length;
      const stripes = ev.potted.filter(id => id >= 9 && id <= 15).length;
      const hitKind = groupOf(rs, ev.firstHit);
      if (solids > 0 && stripes === 0 && hitKind === 'solid') {
        rs.groups[me] = 'solid'; rs.groups[opp] = 'stripe'; rs.message = '你方为全色组';
      } else if (stripes > 0 && solids === 0 && hitKind === 'stripe') {
        rs.groups[me] = 'stripe'; rs.groups[opp] = 'solid'; rs.message = '你方为花色组';
      }
      /* 两色同进、或进的球与首触异类 → 不定组（spec 修正条目），由下一杆决定 */
    }

    /* 阶段推进 */
    if (rs.phase === 'break') rs.phase = 'grouping';
    if (rs.groups[me] && rs.phase === 'grouping') rs.phase = 'playing';
    if (canShootBlack8(rs, me)) rs.phase = 'black8';

    /* 犯规处罚：对方获自由球 */
    if (foul) {
      out.foul = true; out.ballInHand = true;
      rs.ballInHand = true;
      rs.turn = opp; out.nextTurn = opp;
      rs.message = foulMsg + '，对方自由球';
      return { rs, outcome: out };
    }

    /* 流转：进球连击，否则换对方 */
    if (ev.potted.length > 0) {
      out.continueShot = true;
      rs.message = !myGroup && rs.groups[me] ? '定组成功，继续击球' : '进球，继续击球';
    } else {
      rs.turn = opp; out.nextTurn = opp;
      rs.message = '换对方击球';
    }
    return { rs, outcome: out };
  }

  return { newGame, consume, groupOf, canShootBlack8, isMyBall };
});

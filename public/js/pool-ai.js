/* pool-ai.js — 桌球 AI：几何瞄准 + 候选枚举 + 前向模拟评分（浏览器 / Node 通用） */
(function (root, factory) {
  if (typeof module !== 'undefined') module.exports = factory();
  else root.PoolAi = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const P = (typeof module !== 'undefined') ? require('./pool-phys.js') : window.PoolPhys;
  const R = (typeof module !== 'undefined') ? require('./pool-rules.js') : window.PoolRules;

  /* ---------- 幽灵球瞄准 ---------- */
  function aimAt(cue, target, pocket) {
    const dx = target.x - pocket.x, dy = target.y - pocket.y;
    const d = Math.hypot(dx, dy) || 1e-9;
    const gx = target.x + (dx / d) * P.BALL_R * 2;   // 幽灵球心：目标球背对袋口延长 2R
    const gy = target.y + (dy / d) * P.BALL_R * 2;
    return { angle: Math.atan2(gy - cue.y, gx - cue.x), ghost: { x: gx, y: gy } };
  }

  /* ---------- 通道检测：from→to 线段两侧 2R 范围内无其他球 ---------- */
  function clearPath(from, to, balls, ignoreIds) {
    const wx = to.x - from.x, wy = to.y - from.y;
    const L = Math.hypot(wx, wy) || 1e-9;
    for (const b of balls) {
      // 缺 potted 字段按非 potted 处理（Task 7 positional 会用 simulate 帧里的球数组调用）
      if ((b.potted || false) || (ignoreIds || []).includes(b.id)) continue;
      const t = ((b.x - from.x) * wx + (b.y - from.y) * wy) / (L * L);
      if (t < 0 || t > 1) continue;
      const px = from.x + t * wx, py = from.y + t * wy;
      if (Math.hypot(b.x - px, b.y - py) < P.BALL_R * 2 * 0.98) return false;
    }
    return true;
  }

  /* ---------- 候选枚举 ---------- */
  const MAX_CANDS = 60;
  function enumerate(state, rs, who) {
    const cue = state.cue;
    const balls = state.balls.filter(b => !b.potted);
    const g = rs.groups[who];
    // 组别判定统一走 PoolRules.groupOf（brief Interfaces 声明消费项；id 8/0 归 black8/cue 不会误入组）
    const mine = g ? balls.filter(b => R.groupOf(rs, b.id) === g)
                   : balls.filter(b => b.id !== 8);
    const canBlack8 = g && (rs.pottedBy[who] || []).filter(id => R.groupOf(rs, id) === g).length >= 7;
    const targets = canBlack8 ? balls.filter(b => b.id === 8) : mine;
    const cands = [];
    for (const t of targets) {
      P.POCKETS.forEach((pk, pIdx) => {
        const { angle, ghost } = aimAt(cue, t, pk);
        /* 两段通道都要畅通：母球→幽灵球、幽灵球→袋口 */
        if (!clearPath(cue, ghost, balls, [t.id])) return;
        if (!clearPath(t, pk, balls, [t.id])) return;
        const dist = Math.hypot(t.x - pk.x, t.y - pk.y);   // 目标球到袋口距离（排序用）
        for (const power of [0.35, 0.6, 0.9]) {
          cands.push({ angle, power, spinX: 0, spinY: 0, targetId: t.id, pocketIdx: pIdx, ghost, dist });
        }
      });
    }
    /* 距离袋口越近排越前，截断到 MAX_CANDS */
    cands.sort((a, b) => a.dist - b.dist);
    return cands.slice(0, MAX_CANDS);
  }

  return { aimAt, clearPath, enumerate, MAX_CANDS };
});

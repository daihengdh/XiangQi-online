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
  /* P-3 性能修复：散乱局面 60 候选 × 全程 simulate 同步评分阻塞主线程 65s+（Task 14 验收实测）。
   * 枚举已按「目标球→袋口距离」升序，几何距离远的进球概率低——只取最近 20 个进入评分，其余放弃 */
  const MAX_SCORE_CANDS = 20;
  const SCORE_MAX_STEPS = 720;   // 评分模拟早停步数（720 步 = 6s 物理上限，进球/走位判断足够）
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

  /* ---------- 五档参数（spec 6.2） ---------- */
  const AIM_ERR = { 1: 1.5, 2: 0.8, 3: 0.4, 4: 0.15, 5: 0.03 };   // 度
  const POW_ERR = { 1: 0.20, 2: 0.12, 3: 0.08, 4: 0.05, 5: 0.03 };

  /* 前向模拟评分（spec 6.1）。P-3：普通候选 720 步早停（6s 物理上限，进球/走位判断足够）；
   * 黑八终局候选不降——胜负判定必须完整模拟到停 */
  function scoreShot(state, rs, who, c) {
    const r = P.simulate(state, c, c.targetId === 8 ? undefined : SCORE_MAX_STEPS);
    let s = 0;
    const myGroup = rs.groups[who];
    const cleared = myGroup && (rs.pottedBy[who] || []).filter(id => (id <= 7 ? 'solid' : 'stripe') === myGroup).length >= 7;
    for (const id of r.events.potted) {
      const g = id === 8 ? 'black8' : (id <= 7 ? 'solid' : 'stripe');
      if (id === 8) s += cleared ? 500 : -200;                       // 黑八：能赢/提前送
      else if (!myGroup || g === myGroup) s += 50;                    // 己方球
      else s += 5;                                                    // 对方球（少量分不鼓励）
    }
    if (r.events.cueBallPotted) s -= 100;                             // 母球落袋（spec 犯规 -100）
    if (r.events.firstHit === null) s -= 60;                          // 空杆犯规风险
    /* 走位粗估：母球停点与各己方球的可达性 */
    const last = r.frames[r.frames.length - 1];
    s += positional(last, state, who) * 2;
    return s;
  }

  function positional(lastFrame, origState, who) {
    /* 简化走位分：母球停点到最近己方球有畅通路径 +，太贴库 - */
    const cue = { x: lastFrame.cue.x, y: lastFrame.cue.y };
    let best = -5;
    for (const b of lastFrame.balls) {
      if (b.id === 8 || b.vx !== 0) continue;
      const d = Math.hypot(b.x - cue.x, b.y - cue.y);
      if (d < 300 || d > 1600) continue;
      if (clearPath(cue, b, lastFrame.balls, [b.id])) best = Math.max(best, 10);   // 忽略被检测球自身（其在终点 t≈1 恒自否定）；帧球数组缺 potted 字段按非 potted 处理
    }
    const nearRail = cue.x < P.BALL_R * 2 || cue.y < P.BALL_R * 2 ||
                     cue.x > P.TABLE_W - P.BALL_R * 2 || cue.y > P.TABLE_H - P.BALL_R * 2;
    return best - (nearRail ? 5 : 0);
  }

  /* 无进球候选：安全杆——轻推最近己方球碰库（chooseShot / chooseShotAsync 共用兜底） */
  function safeShot(state, rs, who) {
    const balls = state.balls.filter(b => !b.potted && b.id !== 8);
    const g = rs.groups[who];
    const mine = g ? balls.filter(b => (b.id <= 7 ? 'solid' : 'stripe') === g) : balls;
    if (!mine.length) return { angle: 0, power: 0.2, spinX: 0, spinY: 0, targetId: null, pocketIdx: -1 };
    const t = mine.sort((a, b) => Math.hypot(a.x - state.cue.x, a.y - state.cue.y) - Math.hypot(b.x - state.cue.x, b.y - state.cue.y))[0];   // mine 是 filter 新数组，可原地排：取距母球最近者，0.25 力度才够得着
    return { angle: Math.atan2(t.y - state.cue.y, t.x - state.cue.x), power: 0.25, spinX: 0, spinY: 0, targetId: t.id, pocketIdx: -1 };
  }

  /* 执行层误差（spec 6.2：算法层相同，误差只在执行层；chooseShot / chooseShotAsync 共用） */
  function applyLevelError(best, level) {
    const errDeg = AIM_ERR[level] * (Math.random() * 2 - 1);
    const errPow = POW_ERR[level] * (Math.random() * 2 - 1);
    best.angle += errDeg * Math.PI / 180;
    best.power = Math.min(1, Math.max(0.05, best.power * (1 + errPow)));
    return best;
  }

  /* 评分选杆（同步版）：保留给 Node 测试与兼容（P-3 前先筛 20 候选，整体耗时已大幅下降） */
  function chooseShot(state, rs, who, level) {
    const cands = enumerate(state, rs, who).slice(0, MAX_SCORE_CANDS);   // P-3 预筛：按 dist 升序取最近 20
    if (!cands.length) return safeShot(state, rs, who);
    let best = null, bestScore = -Infinity;
    for (const c of cands) {
      const s = scoreShot(state, rs, who, c);
      if (s > bestScore) { bestScore = s; best = c; }
    }
    return applyLevelError(best, level);
  }

  /* 异步分片评分（P-3）：每批 5 个候选，批间 setTimeout(0) 让出主线程——AI 思考期间页面渲染不冻结。
   * 评分逻辑与 chooseShot 完全一致，仅调度方式不同 */
  async function chooseShotAsync(state, rs, who, level) {
    const cands = enumerate(state, rs, who).slice(0, MAX_SCORE_CANDS);
    if (!cands.length) return safeShot(state, rs, who);
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < cands.length; i += 5) {
      for (const c of cands.slice(i, i + 5)) {
        const s = scoreShot(state, rs, who, c);
        if (s > bestScore) { bestScore = s; best = c; }
      }
      if (i + 5 < cands.length) await new Promise(r => setTimeout(r, 0));   // 批间让出（最后一批不必）
    }
    return applyLevelError(best, level);
  }

  return { aimAt, clearPath, enumerate, chooseShot, chooseShotAsync, AIM_ERR, POW_ERR, MAX_CANDS, MAX_SCORE_CANDS };
});

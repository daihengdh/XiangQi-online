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

/* ---------- 4. 回归：撞静止球（评审 Finding 2） ---------- */
{
  /* 母球满力撞前方静止球：静止球获得速度、不穿透 */
  const s = P.rackBalls();
  s.cue.x = 1000; s.cue.y = 800; s.cue.vx = P.V_MAX; s.cue.vy = 0; s.cue.sleeping = false;
  s.balls = [{ id: 1, x: 1200, y: 800, vx: 0, vy: 0, sleeping: true, spinX: 0, spinY: 0 }];
  for (let i = 0; i < 10; i++) P.step(s, P.DT);
  const cue = s.cue, one = s.balls[0];
  const d = Math.hypot(cue.x - one.x, cue.y - one.y);
  assert(one.vx > 0, `满力撞静止球后静止球获得速度（${one.vx.toFixed(0)} mm/s）`);
  assert(d >= P.BALL_R * 2 - 0.01, `撞静止球不穿透（间距 ${d.toFixed(2)} ≥ ${P.BALL_R * 2}）`);
}
{
  /* 反向：静止母球 + 滚入目标球——「静止外层 a + 运动内层 b」配对，
   * 旧的「只跳过外层静止球」扫掠逻辑会整对漏检（目标球直接穿过母球），此用例做判别 */
  const s = P.rackBalls();
  s.cue.x = 1000; s.cue.y = 800; s.cue.vx = 0; s.cue.vy = 0; s.cue.sleeping = true;
  s.balls = [{ id: 1, x: 1600, y: 800, vx: -P.V_MAX, vy: 0, sleeping: false, spinX: 0, spinY: 0 }];
  for (let i = 0; i < 20; i++) P.step(s, P.DT);
  const cue = s.cue, one = s.balls[0];
  const d = Math.hypot(cue.x - one.x, cue.y - one.y);
  assert(cue.vx !== 0, `滚入球撞静止母球后母球获得速度（${cue.vx.toFixed(0)} mm/s）`);
  assert(d >= P.BALL_R * 2 - 0.01, `滚入球撞母球不穿透（间距 ${d.toFixed(2)} ≥ ${P.BALL_R * 2}）`);
}

/* ---------- 5. 回归：斜碰后接触对 C<0 空转漏检（评审 Finding 1） ---------- */
{
  /* 斜碰解析后两球恰处接触距离，浮点舍入可使 C≈-1e-11 < 0；旧 sweep 对「分离中的重叠对」
   * 无条件返回 t=0 → resolvePair 拒绝 → 子步空转烧尽 8 次预算 → 兜底无检查推进，
   * 同一步内球1→球2 的连环碰撞被漏掉并穿透。坐标为搜索得到的确定性触发配置。 */
  const s = P.rackBalls();
  s.cue = { id: 0, x: 1000, y: 800, vx: 3051.53206678281, vy: -440.8387882016103, sleeping: false, spinX: 0, spinY: 0 };
  s.balls = [
    { id: 1, x: 1410.0370601971103, y: 766.046442472292, vx: 0, vy: 0, sleeping: true, spinX: 0, spinY: 0 },
    { id: 2, x: 1472.0870951772313, y: 785.9038254561037, vx: 0, vy: 0, sleeping: true, spinX: 0, spinY: 0 },
  ];
  let minCueB1 = Infinity, minB1B2 = Infinity, b2Moved = false;
  for (let i = 0; i < 40; i++) {
    P.step(s, P.DT);
    minCueB1 = Math.min(minCueB1, Math.hypot(s.cue.x - s.balls[0].x, s.cue.y - s.balls[0].y));
    minB1B2 = Math.min(minB1B2, Math.hypot(s.balls[0].x - s.balls[1].x, s.balls[0].y - s.balls[1].y));
    if (s.balls[1].vx !== 0 || s.balls[1].vy !== 0) b2Moved = true;
  }
  assert(minCueB1 >= P.BALL_R * 2 - 0.01, `斜碰连环：母球-球1 不穿透（最小间距 ${minCueB1.toFixed(2)}）`);
  assert(minB1B2 >= P.BALL_R * 2 - 0.01, `斜碰连环：球1-球2 不穿透（最小间距 ${minB1B2.toFixed(2)}）`);
  assert(b2Moved, '斜碰连环：球2 被连锁撞上并获得速度');
}

/* ---------- 4. 库边反射 ---------- */
{
  /* 初速修正：brief 原稿 vx=1000 在摩擦 900 下只滚约 560mm（实测停在 x≈960），到不了右库（球心接触需 x>2792.8）；
   * vx=2150 碰右库后弹回约 99mm 停在 x≈2691，落在断言的库边 200mm 窗口内（实测值） */
  const s = P.rackBalls();
  s.cue.x = 400; s.cue.y = P.TABLE_H / 2; s.cue.vx = 2150; s.cue.vy = 0; s.cue.sleeping = false;
  s.balls = [];
  for (let i = 0; i < 600; i++) P.step(s, P.DT);   // 5 秒
  assert(s.cue.vx > 0 || s.cue.x > 400, '碰右库反弹后仍在台内');
  assert(s.cue.x > P.TABLE_W - P.BALL_R - 200, '反弹发生在右库附近');
  assert(s.cue.x < P.TABLE_W, '球不飞出台面');
}
{
  /* 45° 入射角反射对称性
   * 起点/初速修正：brief 原稿 (200,200)@(800,800) 到不了任何库边（实测停在 (706,706)），且该点沿 45°
   * 下行几何上必先碰下库、右库不可能首触；改为 (2000,200)@(1200,1200)——右库为首次反弹，
   * 「vx 反转 vy 不变」在反弹瞬间直接成立（实测） */
  const s = P.rackBalls();
  s.cue.x = 2000; s.cue.y = 200; s.cue.vx = 1200; s.cue.vy = 1200; s.cue.sleeping = false;
  s.balls = [];
  let hit = null;
  for (let i = 0; i < 600; i++) {
    P.step(s, P.DT);
    if (s.cue.vx < 0 && s.cue.vy > 0) { hit = true; break; }  // 反弹方向：x 反转 y 保持
  }
  assert(hit, '右上库 45° 反射：vx 反转 vy 不变');
}

/* ---------- 5. 袋口 ---------- */
{
  const s = P.rackBalls();
  s.cue.x = P.TABLE_W - 200; s.cue.y = P.BALL_R * 1.2;   // 右上角袋口通道
  s.cue.vx = 1200; s.cue.vy = 0; s.cue.sleeping = false;
  s.balls = [];
  let potted = false;
  for (let i = 0; i < 600; i++) {
    P.step(s, P.DT);
    if (s._events && s._events.some(e => e.type === 'pot' && e.id === 0)) { potted = true; break; }
  }
  assert(potted, '母球直冲角袋被判入袋');
  assert(s.cue.potted === true, '母球标记 potted 移出台面');
}

/* ---------- 6. 旋转 ---------- */
{
  /* 低杆：直球打目标球正碰，母球碰后回缩（vx 变负） */
  const state = P.rackBalls();
  state.cue.x = 800; state.cue.y = P.TABLE_H / 2; state.cue.vx = 0; state.cue.vy = 0;
  state.balls = [{ id: 1, x: 1100, y: P.TABLE_H / 2, vx: 0, vy: 0, spinX: 0, spinY: 0 }];
  const r = P.simulate(state, { angle: 0, power: 0.5, spinX: 0, spinY: -0.8 });
  assert(r.events.firstHit === 1, '低杆正碰：首触 1 号球');
  assert(state.cue.vx === 0 && state.cue.vy === 0, 'simulate 不改入参（深拷贝隔离）');
  /* 原 brief 断言读末帧速度（「目标球被打向 +x」+「低杆使母球碰后速度小于目标球（回缩趋势）」），
   * 但末帧 = allStopped 退出后 push 的全停终局快照，速度恒为 0——实测 3 断言任何实现/调参不可满足，
   * Task 4 裁决改读 hitFrame（firstHit 事件发生后 push 的首个快照帧），原断言文字保留在此作改法依据 */
  const hf = r.hitFrame;
  assert(hf && hf.cue.vx < hf.balls.find(b => b.id === 1).vx, '低杆回缩趋势：碰后母球速度小于目标球');
  assert(hf.cue.vx < 0, '低杆回缩：碰后母球速度反向');   // 判别力：无旋对照 hitFrame 母球 vx=+52.9 会挂
}
{
  /* 高杆：同局面 spinY=+0.8，母球碰后仍向 +x（跟进） */
  const state = P.rackBalls();
  state.cue.x = 800; state.cue.y = P.TABLE_H / 2;
  state.balls = [{ id: 1, x: 1100, y: P.TABLE_H / 2, vx: 0, vy: 0, spinX: 0, spinY: 0 }];
  const r = P.simulate(state, { angle: 0, power: 0.5, spinX: 0, spinY: 0.8 });
  /* 原 brief 断言「高杆跟进：母球碰后保持大部分前向速度」（末帧 cue.vx > tgt.vx*0.8）同上不可满足；
   * Task 4 裁决改读 hitFrame、阈值 0.8→0.3（无旋转时碰后仅 0.025v < 0.285v 断言失败，真正区分旋转效果） */
  const hf = r.hitFrame;
  assert(hf && hf.cue.vx > hf.balls.find(b => b.id === 1).vx * 0.3, '高杆跟进：母球碰后保持显著前向速度');
}

/* ---------- 7. simulate 事件完整性 ---------- */
{
  const state = P.rackBalls();
  state.balls = [];                                  // 只有母球，打向右库
  state.cue.x = 800; state.cue.y = P.TABLE_H / 2;
  const r = P.simulate(state, { angle: 0, power: 0.4, spinX: 0, spinY: 0 });
  assert(r.events.firstHit === null, '空台未触球 firstHit=null');
  assert(r.events.railContact === true, '碰库 railContact=true');
  assert(Array.isArray(r.events.potted) && r.events.potted.length === 0, 'potted 为数组');
  assert(r.frames.length > 10, 'frames 有插值帧');
  assert(Object.prototype.hasOwnProperty.call(r.frames[0].cue, 'potted'), '帧快照包含母球 potted 状态');
  assert(r.frames[0].balls.every(b => Object.prototype.hasOwnProperty.call(b, 'potted')), '帧快照包含目标球 potted 状态');
}

/* ---------- 8. 塞：spinX 库边出射角偏折（对照） ---------- */
{
  /* spec 4.5 左右塞：同杆同力仅 spinX 不同（0 vs +0.8），右库反弹后出射方向角应显著不同。
   * 理论偏折 = spinX·0.5rad（无衰减 22.9°）；simulate 内 spin 随 ~1.55s 飞行衰减（0.6^1.55≈0.45）
   * 后约 10°，5° 阈值留余量。角差用 atan2 卷绕到 (-π,π]，防 ±π 环绕误判 */
  const run = spinX => {
    const state = P.rackBalls();
    state.balls = [];                                  // 只有母球，打向右库（同第 7 段场景）
    state.cue.x = 800; state.cue.y = P.TABLE_H / 2;
    const r = P.simulate(state, { angle: 0, power: 0.4, spinX, spinY: 0 });
    const f = r.frames.find(f => f.cue.vx < 0);        // 右库反弹后首个母球速度帧
    return { r, ang: Math.atan2(f.cue.vy, f.cue.vx) };
  };
  const a0 = run(0), a8 = run(0.8);
  assert(a0.r.events.railContact && a8.r.events.railContact, '两杆均判碰库（对照前提）');
  const diff = Math.atan2(Math.sin(a8.ang - a0.ang), Math.cos(a8.ang - a0.ang));
  assert(Math.abs(diff) > 5 * Math.PI / 180, '塞使库边出射角显著偏折');
}

console.log(`\npool-phys: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

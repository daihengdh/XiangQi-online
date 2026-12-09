/* test-jieqi.js — 揭棋规则引擎单元测试：node test/test-jieqi.js */
'use strict';
const XQ = require('../public/js/rules.js');
const XQJ = require('../public/js/rules-jieqi.js');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('  ✗ FAIL: ' + msg); }
}
function eq(a, b, msg) { assert(a === b, `${msg}（期望 ${b}，实际 ${a}）`); }
function arrEq(a, b, msg) {
  const sa = [...a].sort((x, y) => x - y).join(','), sb = [...b].sort((x, y) => x - y).join(',');
  assert(sa === sb, `${msg}：实际[${sa}] 期望[${sb}]`);
}
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const { START_ROLE, shuffleLayout, stateFromJieqi, legalMovesJ, genMovesJ, makeJ, unmakeJ,
        statusJ, fenOfJ, moveToChineseJ, roleOf } = XQJ;
const K = XQ.K, A = XQ.A, B = XQ.B, N = XQ.N, R = XQ.R, C = XQ.C, P = XQ.P;
const sq = (r, c) => r * 9 + c;
const mFrom = m => m >>> 7, mTo = m => m & 127;
function tosOf(st, from) { return legalMovesJ(st).filter(m => mFrom(m) === from).map(mTo); }

/* 用稀疏棋子表构造揭棋局面（避免手写 FEN 出错） */
function darkSqs(list) {
  const a = new Uint8Array(90);
  for (const s of list || []) a[s] = 1;
  return a;
}
function layoutOf(obj) {
  const a = new Int8Array(90);
  for (const k in obj || {}) a[+k] = obj[k];
  return a;
}
function fenFrom(pieces, turn) {
  const b = new Int16Array(90);
  for (const it of pieces) b[it[0] * 9 + it[1]] = it[2];
  return XQ.toFEN({ board: b, turn: turn === 'b' ? XQ.BLACK : XQ.RED });
}
function posState(pieces, turn, opts) {
  opts = opts || {};
  const st = stateFromJieqi(fenFrom(pieces, turn), opts.hidden || null, opts.layout || null);
  if (opts.idle != null) st.jq.idlePlies = opts.idle;
  return st;
}
function materialCount(layout, side) {
  const c = { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  for (let s = 0; s < 90; s++) {
    const p = layout[s];
    if (p && Math.sign(p) === side) c[Math.abs(p)]++;
  }
  return c;
}

/* ---------- 0. 初始角色表 START_ROLE ---------- */
{
  const std = XQ.stateFromFEN(XQ.START_FEN);
  let diff = 0;
  for (let s = 0; s < 90; s++) if (START_ROLE[s] !== std.board[s]) diff++;
  eq(diff, 0, 'START_ROLE 与 START_FEN 逐格一致（红正黑负）');
  eq(START_ROLE.length, 90, 'START_ROLE 长度 90');
  eq(START_ROLE instanceof Int8Array, true, 'START_ROLE 为 Int8Array');
  eq(roleOf(sq(0, 4)), -K, 'roleOf 黑将位=将');
  eq(roleOf(sq(9, 4)), K, 'roleOf 红帅位=帅');
  eq(roleOf(sq(6, 0)), P, 'roleOf 红兵点=兵');
  eq(roleOf(sq(3, 0)), -P, 'roleOf 黑卒点=卒');
  eq(roleOf(sq(5, 4)), 0, 'roleOf 空位=0');
}

/* ---------- 1. 摆法：帅将明置、30 暗子、每方兵种计数 ---------- */
const NAMES = { 2: '仕/士', 3: '相/象', 4: '马', 5: '车', 6: '炮', 7: '兵/卒' };
const EXPECT = { 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 5 };
{
  const { layout, hidden } = shuffleLayout();
  eq(hidden[sq(0, 4)], 0, '黑将固定明置');
  eq(hidden[sq(9, 4)], 0, '红帅固定明置');
  eq(hidden.length, 90, 'hidden 长度 90');
  eq(layout.length, 90, 'layout 长度 90');
  let hid = 0, extraKing = 0, redHid = 0, blackHid = 0;
  for (let s = 0; s < 90; s++) {
    if (hidden[s]) { hid++; if (s < 45) blackHid++; else redHid++; }
    if (Math.abs(layout[s]) === K) extraKing++;
  }
  eq(hid, 30, '暗子共 30 个');
  eq(redHid, 15, '红方 15 个暗子');
  eq(blackHid, 15, '黑方 15 个暗子');
  eq(extraKing, 0, 'layout 不含将帅（帅将明置）');
  let bad = 0;
  for (let s = 0; s < 90; s++) {
    const p = layout[s];
    if (!p) { if (hidden[s]) bad++; continue; }
    if (!hidden[s]) bad++;                                   // 有真实身份必为暗子
    if (START_ROLE[s] === 0 || Math.abs(START_ROLE[s]) === K) bad++;  // 只在本方初始点
    if ((p > 0) !== (START_ROLE[s] > 0)) bad++;              // 颜色一致
  }
  eq(bad, 0, 'layout 只出现在本方初始点且与 hidden/颜色一致');
  const red = materialCount(layout, 1), black = materialCount(layout, -1);
  for (const t of [2, 3, 4, 5, 6, 7]) {
    eq(red[t], EXPECT[t], `红方${NAMES[t]}数量`);
    eq(black[t], EXPECT[t], `黑方${NAMES[t]}数量`);
  }
}

/* ---------- 1b. 摆法可复现：固定种子两次一致 ---------- */
{
  const a = shuffleLayout(mulberry32(42));
  const b = shuffleLayout(mulberry32(42));
  let same = true;
  for (let s = 0; s < 90; s++) {
    if (a.layout[s] !== b.layout[s] || a.hidden[s] !== b.hidden[s]) same = false;
  }
  assert(same, '固定随机种子 42 两次摆法完全一致（可复现）');
  const c = shuffleLayout(mulberry32(43));
  let diff = 0;
  for (let s = 0; s < 90; s++) if (a.layout[s] !== c.layout[s]) diff++;
  assert(diff > 0, '不同种子摆法不同');
}

/* ---------- 2. 暗子按占位角色走（不看真实身份） ---------- */
{
  const { layout, hidden } = shuffleLayout(mulberry32(7));
  layout[sq(6, 0)] = R;                    // 红兵点暗子真实身份=车
  const st = stateFromJieqi(XQ.START_FEN, hidden, layout);
  eq(legalMovesJ(st).length, 44, '开局揭棋着法数 44（暗子按角色=标准开局）');
  const ms = legalMovesJ(st).filter(m => mFrom(m) === sq(6, 0));
  eq(ms.length, 1, '兵点暗子只有一步');
  eq(mTo(ms[0]), sq(5, 0), '兵点暗子只能前进一步');
  const r = makeJ(st, ms[0]);
  eq(r.flip, R, '翻开身份为车');
  eq(r.cap, 0, '未吃子');
  eq(st.jq.hidden[sq(6, 0)], 0, '起点暗置清除');
  eq(st.jq.hidden[sq(5, 0)], 0, '落点明置');
  eq(st.board[sq(5, 0)], R, '落点替换为真实车');
  eq(st.board[sq(6, 0)], 0, '起点清空');
  eq(st.jq.idlePlies, 0, '翻子 idlePlies 归零');
  eq(st.turn, XQ.BLACK, '翻开后换黑走');
  eq(st.ply, 1, 'ply=1');
  // 黑将走一步，再看红车是否按真实身份（车）走
  const bm = legalMovesJ(st).find(m => mFrom(m) === sq(0, 4) && mTo(m) === sq(1, 4));
  assert(!!bm, '黑将可走一步');
  makeJ(st, bm);
  const rookTos = tosOf(st, sq(5, 0));
  assert(rookTos.includes(sq(4, 0)), '翻开后按车纵走');
  assert(rookTos.includes(sq(3, 0)), '翻开后按车可吃黑卒');
  assert(!rookTos.includes(sq(2, 0)), '黑卒挡住不能越子');
  // 两步撤销完整还原
  unmakeJ(st); unmakeJ(st);
  eq(fenOfJ(st), XQ.START_FEN, '两步撤销还原 FEN');
  eq(st.turn, XQ.RED, '两步撤销还原行棋方');
  eq(st.ply, 0, '两步撤销还原 ply');
  eq(st.jq.idlePlies, 0, '两步撤销还原 idlePlies');
  eq(st.jq.hidden[sq(6, 0)], 1, '两步撤销还原暗置');
  eq(st.jq.undo.length, 0, '撤销栈清空');
}
{
  const { layout, hidden } = shuffleLayout(mulberry32(11));
  layout[sq(9, 0)] = P;                    // 红车点暗子真实身份=兵
  const st = stateFromJieqi(XQ.START_FEN, hidden, layout);
  arrEq(tosOf(st, sq(9, 0)), [sq(8, 0), sq(7, 0)], '车点暗子按车走（与真实兵种无关）');
  const r = makeJ(st, XQ.encode(sq(9, 0), sq(8, 0)));
  eq(r.flip, P, '翻开后真实身份是兵');
  eq(st.board[sq(8, 0)], P, '落点替换为兵');
  const bm = legalMovesJ(st).find(m => mFrom(m) === sq(0, 4) && mTo(m) === sq(1, 4));
  makeJ(st, bm);
  arrEq(tosOf(st, sq(8, 0)), [sq(7, 0)], '翻开为兵后只能前进一步');
}

/* ---------- 3. 明仕出宫 / 明相过河 vs 暗仕暗相受限 ---------- */
{
  const st = posState([[0, 3, -K], [8, 4, A], [9, 4, K]], 'w');
  arrEq(tosOf(st, sq(8, 4)), [sq(7, 3), sq(7, 5), sq(9, 3), sq(9, 5)], '明仕可出九宫斜走一步');
}
{
  const pieces = [[0, 3, -K], [9, 3, A], [9, 4, K]];
  const stDark = posState(pieces, 'w', { hidden: darkSqs([sq(9, 3)]), layout: layoutOf({ [sq(9, 3)]: A }) });
  arrEq(tosOf(stDark, sq(9, 3)), [sq(8, 4)], '暗仕只能在九宫内斜走');
  const stOpen = posState(pieces, 'w');
  arrEq(tosOf(stOpen, sq(9, 3)), [sq(8, 2), sq(8, 4)], '同一位置明仕可出宫到(8,2)');
}
{
  const st = posState([[0, 3, -K], [5, 4, B], [9, 4, K]], 'w');
  const tos = tosOf(st, sq(5, 4));
  eq(tos.length, 4, '明相四个田字点均可走');
  assert(tos.includes(sq(3, 2)) && tos.includes(sq(3, 6)), '明相可过河走田字');
}
{
  const base = [[0, 3, -K], [9, 2, B], [9, 4, K]];
  const st = posState(base, 'w', { hidden: darkSqs([sq(9, 2)]), layout: layoutOf({ [sq(9, 2)]: B }) });
  const tos = tosOf(st, sq(9, 2));
  arrEq(tos, [sq(7, 0), sq(7, 4)], '暗相按原规则两路田字');
  assert(tos.every(t => ((t / 9) | 0) >= 5), '暗相不能过河');
  const st2 = posState([[0, 3, -K], [8, 1, -P], [9, 2, B], [9, 4, K]], 'w',
    { hidden: darkSqs([sq(9, 2)]), layout: layoutOf({ [sq(9, 2)]: B }) });
  arrEq(tosOf(st2, sq(9, 2)), [sq(7, 4)], '暗相仍受塞象眼限制');
}

/* ---------- 4. idlePlies：翻子/吃子清零、明子递增、40 回合（80 步）判和 ---------- */
{
  const { layout, hidden } = shuffleLayout(mulberry32(9));
  const st = stateFromJieqi(XQ.START_FEN, hidden, layout);
  st.jq.idlePlies = 10;
  const m = legalMovesJ(st).find(x => mFrom(x) === sq(6, 0));
  const r = makeJ(st, m);
  assert(r.flip !== 0, '该着为翻子');
  eq(st.jq.idlePlies, 0, '翻子清零 idlePlies');
  unmakeJ(st);
  eq(st.jq.idlePlies, 10, '撤销还原 idlePlies');
}
{
  const pieces = [[0, 3, -K], [4, 0, -P], [5, 0, R], [9, 4, K]];
  const st = posState(pieces, 'w', { idle: 10 });
  const r1 = makeJ(st, XQ.encode(sq(5, 0), sq(5, 1)));
  eq(r1.cap, 0, '明车平移不吃子');
  eq(r1.flip, 0, '明车平移不翻子');
  eq(st.jq.idlePlies, 11, '无吃无翻 idlePlies+1');
  makeJ(st, XQ.encode(sq(0, 3), sq(1, 3)));
  eq(st.jq.idlePlies, 12, '黑将平移继续 +1');
  makeJ(st, XQ.encode(sq(5, 1), sq(5, 2)));
  eq(st.jq.idlePlies, 13, '连续无吃无翻继续 +1');
  unmakeJ(st); unmakeJ(st); unmakeJ(st);
  eq(st.jq.idlePlies, 10, '三步撤销还原 idlePlies');
  const st2 = posState(pieces, 'w', { idle: 10 });
  const r2 = makeJ(st2, XQ.encode(sq(5, 0), sq(4, 0)));
  eq(r2.cap, -P, '吃掉黑卒');
  eq(st2.jq.idlePlies, 0, '吃子清零 idlePlies');
}
{
  const st = posState([[0, 3, -K], [5, 0, R], [9, 4, K]], 'w', { idle: 79 });
  let s = statusJ(st);
  assert(!s.over, 'idlePlies=79 未判和');
  st.jq.idlePlies = 80;
  s = statusJ(st);
  assert(s.over && s.winner === 0 && s.reason === 'sixty', 'idlePlies=80 判和（40 回合，reason=sixty）');
}
{
  const s = statusJ(posState([[0, 3, -K], [9, 4, K]], 'w'));
  assert(s.over && s.winner === 0 && s.reason === 'bare', '双方仅剩将帅判和（reason=bare）');
  const st2 = posState([[0, 3, -K], [3, 0, -P], [9, 4, K]], 'w',
    { hidden: darkSqs([sq(3, 0)]), layout: layoutOf({ [sq(3, 0)]: P }) });
  assert(!statusJ(st2).over, '还有暗子时不算 bare');
}

/* ---------- 5. 将军：翻开形成将军；送将/亮将非法 ---------- */
{
  // 红兵点(6,4)暗子真实为车，翻到(5,4)后沿中路照将黑将(0,4)
  const st = posState([[0, 4, -K], [6, 4, P], [9, 4, K]], 'w',
    { hidden: darkSqs([sq(6, 4)]), layout: layoutOf({ [sq(6, 4)]: R }) });
  const m = XQ.encode(sq(6, 4), sq(5, 4));
  assert(legalMovesJ(st).includes(m), '翻车着法在合法着法中');
  assert(!XQ.inCheck(st, XQ.BLACK), '走前黑方未被将军');
  const r = makeJ(st, m);
  eq(r.flip, R, '翻开为车');
  assert(XQ.inCheck(st, XQ.BLACK), '翻开后形成将军（check）');
  assert(!statusJ(st).over, '黑方有解，未将死');
}
{
  // 明仕出宫后可斜照红帅：标准 rules.js 的 attackedBy 不查仕，揭棋必须用 inCheckJ
  const st = posState([[0, 4, -K], [8, 4, -A], [9, 3, K]], 'w');
  assert(XQJ.inCheckJ(st, XQ.RED), '明仕斜照红帅（inCheckJ）');
  assert(!XQ.inCheck(st, XQ.RED), '对照：rules.js inCheck 不识别仕的将军');
  arrEq(tosOf(st, sq(9, 3)), [sq(8, 3), sq(9, 4)], '被仕将军时红帅只能躲到(8,3)/(9,4)');
}
{
  // 明相过河后可斜照红帅
  const st = posState([[0, 4, -K], [5, 4, -B], [7, 2, K]], 'w');
  assert(XQJ.inCheckJ(st, XQ.RED), '明相过河斜照红帅（inCheckJ）');
  assert(!XQ.inCheck(st, XQ.RED), '对照：rules.js inCheck 不识别相的将军');
}
{
  // 红仕(8,4) 被黑车(0,4) 牵制：任何斜走都送将 → 全部非法
  const st = posState([[0, 3, -K], [0, 4, -R], [8, 4, A], [9, 4, K]], 'w');
  arrEq(tosOf(st, sq(8, 4)), [], '被牵制的仕不能动（送将非法）');
  assert(legalMovesJ(st).length > 0, '红仍有其他合法着法');
}
{
  // 红车(5,4) 挡住双王照面：横走亮将非法，纵走保持遮挡合法
  const st = posState([[0, 4, -K], [5, 4, R], [9, 4, K]], 'w');
  const tos = tosOf(st, sq(5, 4));
  assert(!tos.includes(sq(5, 3)) && !tos.includes(sq(5, 5)), '横走亮将非法');
  assert(tos.includes(sq(4, 4)) && tos.includes(sq(6, 4)), '纵走保持遮挡合法');
  assert(!tos.includes(sq(0, 4)), '合法着法不允许实际吃将（规则 5.4）');
}
{
  // 暗马(9,7) 挡住黑车(9,8) 对红帅的横线：所有跳走都送将 → 全部非法
  const st = posState([[0, 3, -K], [9, 4, K], [9, 7, N], [9, 8, -R]], 'w',
    { hidden: darkSqs([sq(9, 7)]), layout: layoutOf({ [sq(9, 7)]: N }) });
  const scratch = new Int32Array(256);
  const n = genMovesJ(st, scratch, false);
  let pseudo = 0;
  for (let i = 0; i < n; i++) if ((scratch[i] >>> 7) === sq(9, 7)) pseudo++;
  eq(pseudo, 3, '暗马伪合法着法 3 个');
  arrEq(tosOf(st, sq(9, 7)), [], '暗子送将同样非法（legalMovesJ 过滤）');
}

/* ---------- 6. 将死/困毙、FEN、中文记谱 ---------- */
{
  const fen = '4k4/R8/4P4/9/9/9/2p6/9/9/4K4 w';
  const st = stateFromJieqi(fen);
  const mate = XQ.encode(sq(1, 0), sq(0, 0));
  assert(legalMovesJ(st).includes(mate), '杀着在合法着法中');
  makeJ(st, mate);
  const s = statusJ(st);
  assert(s.over && s.reason === 'checkmate' && s.winner === XQ.RED, '揭棋将死判定');
  unmakeJ(st);
  eq(fenOfJ(st), fen, '将死撤销还原');
}
{
  const st = stateFromJieqi('4k4/3P1P3/9/4P4/9/9/9/9/9/4K4 b');
  const s = statusJ(st);
  assert(s.over && s.reason === 'stalemate' && s.winner === XQ.RED, '揭棋困毙判定');
}
{
  const st = stateFromJieqi(XQ.START_FEN);
  eq(fenOfJ(st), XQ.START_FEN, 'fenOfJ 初始等于 START_FEN');
  eq(moveToChineseJ(st, XQ.encode(sq(7, 7), sq(7, 4))), '炮二平五', '揭棋记谱：炮二平五');
  eq(moveToChineseJ(st, XQ.encode(sq(9, 7), sq(7, 6))), '马二进三', '揭棋记谱：马二进三');
}

/* ---------- 7. 数据兼容：JSON 往返（对象形式 hidden/layout）、无 layout 兜底 ---------- */
{
  const { layout, hidden } = shuffleLayout(mulberry32(21));
  const hObj = {}, lObj = {};
  for (let s = 0; s < 90; s++) {
    if (hidden[s]) hObj[s] = 1;
    if (layout[s]) lObj[s] = layout[s];
  }
  const st = stateFromJieqi(XQ.START_FEN, hObj, lObj);
  eq(st.jq.hidden[sq(6, 0)], 1, 'hidden 对象形式可解析');
  const m = legalMovesJ(st).find(x => mFrom(x) === sq(6, 0));
  const r = makeJ(st, m);
  eq(r.flip, layout[sq(6, 0)], 'layout 对象形式可解析');
  // 客户端拿不到 layout：翻子保留占位角色
  const st2 = stateFromJieqi(XQ.START_FEN, hidden, null);
  const m2 = legalMovesJ(st2).find(x => mFrom(x) === sq(6, 0));
  const r2 = makeJ(st2, m2);
  eq(r2.flip, P, '无 layout 时翻子保留角色（兵）');
  eq(st2.board[mTo(m2)], P, '无 layout 时落点为角色兵');
}
{
  // TypedArray 入参复用同一份数组：服务端 room.jq / 客户端 G.jq 与 st.jq 共享 hidden
  const { layout, hidden } = shuffleLayout(mulberry32(31));
  const st = stateFromJieqi(XQ.START_FEN, hidden, layout);
  assert(st.jq.hidden === hidden && st.jq.layout === layout, 'TypedArray 入参不复制（共享暗置位图）');
  const m = legalMovesJ(st).find(x => mFrom(x) === sq(6, 0));
  makeJ(st, m);
  eq(hidden[sq(6, 0)], 0, '翻子后共享的 hidden 同步更新');
}

/* ---------- 8. 多步撤销 ---------- */
{
  const { layout, hidden } = shuffleLayout(mulberry32(77));
  const st = stateFromJieqi(XQ.START_FEN, hidden, layout);
  const hid0 = Uint8Array.from(hidden);
  const rnd = mulberry32(99);
  const moves = [];
  for (let i = 0; i < 24; i++) {
    const ms = legalMovesJ(st);
    if (!ms.length) break;
    const m = ms[(rnd() * ms.length) | 0];
    moves.push(m);
    makeJ(st, m);
  }
  eq(st.jq.undo.length, moves.length, '撤销栈深度=实际步数');
  while (moves.length) { moves.pop(); unmakeJ(st); }
  eq(fenOfJ(st), XQ.START_FEN, '多步撤销还原 FEN');
  eq(st.ply, 0, '多步撤销还原 ply');
  eq(st.turn, XQ.RED, '多步撤销还原行棋方');
  eq(st.jq.idlePlies, 0, '多步撤销还原 idlePlies');
  eq(st.jq.undo.length, 0, '多步撤销后栈空');
  let hd = 0;
  for (let s = 0; s < 90; s++) if (st.jq.hidden[s] !== hid0[s]) hd++;
  eq(hd, 0, '多步撤销还原 hidden');
}

/* ---------- 9. 随机对局：不变量 ---------- */
{
  const rnd = mulberry32(1234567);
  const games = 60;
  let plies = 0, ended = 0, bad = 0;
  for (let g = 0; g < games && !bad; g++) {
    const { layout, hidden } = shuffleLayout(rnd);
    const st = stateFromJieqi(XQ.START_FEN, hidden, layout);
    for (let i = 0; i < 240; i++) {
      const ms = legalMovesJ(st);
      if (!ms.length || st.jq.idlePlies >= 120) { ended++; break; }
      const fenBefore = fenOfJ(st);
      const hidBefore = Uint8Array.from(st.jq.hidden);
      const idleBefore = st.jq.idlePlies, plyBefore = st.ply, turnBefore = st.turn;
      const m = ms[(rnd() * ms.length) | 0];
      const from = mFrom(m), to = mTo(m);
      const wasDark = st.jq.hidden[from] === 1;
      const capBefore = st.board[to];
      const trueFlip = wasDark ? layout[from] : 0;
      const r = makeJ(st, m);
      plies++;
      if (r.cap !== capBefore) bad++;
      if (wasDark) { if (r.flip !== trueFlip || r.flip === 0) bad++; }
      else if (r.flip !== 0) bad++;
      if (st.jq.hidden[to] !== 0) bad++;
      if (st.jq.idlePlies !== ((capBefore !== 0 || wasDark) ? 0 : idleBefore + 1)) bad++;
      if (st.board[st.kings[0]] !== K || st.board[st.kings[1]] !== -K) bad++;
      for (let s = 0; s < 90; s++) {
        if (!st.jq.hidden[s]) continue;
        if (START_ROLE[s] === 0 || st.board[s] !== START_ROLE[s]) { bad++; break; }
      }
      if (XQ.kingsFacing(st.board, st.kings[0], st.kings[1])) bad++;
      unmakeJ(st);
      if (fenOfJ(st) !== fenBefore || st.jq.idlePlies !== idleBefore ||
          st.ply !== plyBefore || st.turn !== turnBefore) bad++;
      else {
        for (let s = 0; s < 90; s++) if (st.jq.hidden[s] !== hidBefore[s]) { bad++; break; }
      }
      makeJ(st, m);
      if (bad) break;
    }
    if (bad) break;
  }
  eq(bad, 0, '随机揭棋对局不变量（翻子/吃子/暗置/悔棋）');
  console.log(`  随机揭棋：${plies} 步，${ended} 局自然结束`);
}

console.log(`\n揭棋规则测试：${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);

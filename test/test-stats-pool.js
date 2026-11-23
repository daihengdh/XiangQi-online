/* test/test-stats-pool.js — 桌球战绩单元测试：node test/test-stats-pool.js */
'use strict';
/* stats.js 依赖 localStorage——node 无此对象，注入内存版 */
const store = {};
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
};
const S = require('../public/js/stats.js');

let passed = 0, failed = 0;
function assert(cond, msg) { if (cond) { passed++; } else { failed++; console.error('  ✗ FAIL: ' + msg); } }
function eq(a, b, msg) { assert(a === b, `${msg}（期望 ${b}，实际 ${a}）`); }

S.recordPool('测试玩家', 3, true);
S.recordPool('测试玩家', 3, true);
S.recordPool('测试玩家', 3, false);
const sum = S.summary('测试玩家');
eq(sum.pool.total, 3, '桌球总局数');
eq(sum.pool.win, 2, '桌球胜场');
eq(sum.pool.lose, 1, '桌球负场');
eq(sum.pool.rate, 67, '胜率 67%');
eq(sum.pool.byLevel[3][0], 2, '中级胜 2');
eq(sum.pool.byLevel[3][1], 1, '中级负 1');
assert(sum.pve !== undefined, '象棋人机战绩字段不受影响');

/* 旧 localStorage 数据兜底：手工注入无 pool 字段的旧用户 */
const db = JSON.parse(localStorage.getItem('xq-stats-v1'));
db.users['老玩家'] = { pve: { total: 5, win: 3, lose: 2, byLevel: {} }, pvp: { total: 0, win: 0, lose: 0, draw: 0 },
  endgame: { total: 0, win: 0, lose: 0, cleared: [], bestLevel: 0 }, createdAt: 1 };
localStorage.setItem('xq-stats-v1', JSON.stringify(db));
const oldSum = S.summary('老玩家');
eq(oldSum.pool.total, 0, '旧用户 summary 兜底 pool.total=0');
eq(oldSum.pool.rate, 0, '旧用户 summary 兜底胜率 0');
S.recordPool('老玩家', 5, true);
const oldSum2 = S.summary('老玩家');
eq(oldSum2.pool.total, 1, '旧用户 recordPool 不抛错并开始记账');
eq(oldSum2.pool.byLevel[5][0], 1, '旧用户 byLevel 动态建档');
eq(oldSum2.pve.total, 5, '旧用户 pve 原样保留');

/* 昵称隔离：不同昵称战绩独立 */
eq(S.summary('测试玩家').pool.total, 3, '切昵称后战绩独立（测试玩家仍 3 局）');
assert(S.summary('不存在的人') === null, '不存在的用户 summary 返回 null');

console.log(`\nstats-pool: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

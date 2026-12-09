/* rules-jieqi.js — 揭棋规则引擎（浏览器 / Worker / Node 通用）
 * 复用 rules.js 的棋盘与棋子编码：
 *   棋盘 10 行 × 9 列，sq = row*9 + col（row0 顶部黑方，row9 底部红方）
 *   棋子 1帅 2仕 3相 4马 5车 6炮 7兵；正数红方，负数黑方
 *   着法 m = (from << 7) | to
 *
 * 揭棋规则要点：
 *   - 帅/将明置于原位；每方其余 15 子在该方 15 个初始点随机暗置
 *   - 暗子按「占位角色」（START_ROLE[sq]，即标准象棋该格的兵种）行棋，
 *     走到落点翻开并成为真实兵种，此后按真实兵种行棋
 *   - 明仕/士可出九宫斜走一步；明相/象可过河走田字（仍塞象眼）；
 *     暗仕/暗相仍受九宫/不过河限制
 *   - 任何着法不得送将、不得亮将（将帅照面）
 *   - idlePlies：连续「无吃子且无翻子」的步数，>=80（40 回合）判和
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./rules.js'));
  else root.XQJ = factory(root.XQ);
})(typeof self !== 'undefined' ? self : this, function (XQ) {
  'use strict';

  const RED = 1;
  const K = 1, A = 2, B = 3, N = 4, R = 5, C = 6, P = 7;
  const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const KNIGHT = [[-2, -1], [-2, 1], [2, -1], [2, 1], [-1, -2], [1, -2], [-1, 2], [1, 2]];

  /* 初始角色：与 rules.js 的 START_FEN 完全对应（row0 黑底线 … row9 红底线） */
  const ROWS = ['rnbakabnr', '9', '1c5c1', 'p1p1p1p1p', '9', '9', 'P1P1P1P1P', '1C5C1', '9', 'RNBAKABNR'];
  const START_ROLE = (() => {
    const a = new Int8Array(90), MAP = { k: 1, a: 2, b: 3, n: 4, r: 5, c: 6, p: 7 };
    ROWS.forEach((row, r) => {
      let c = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) { c += +ch; continue; }
        const code = MAP[ch.toLowerCase()];
        a[r * 9 + c] = ch === ch.toLowerCase() ? -code : code;
        c++;
      }
    });
    return a;
  })();

  /* 90 格位图/身份表的通用构造：支持数组、TypedArray、JSON 往返后的数字键对象。
   * 已经是 90 长的 TypedArray 时直接复用（不复制）——服务端 room.jq / 客户端 G.jq
   * 与 st.jq 共享同一份 hidden，makeJ 翻子后各处读到的暗置位图自动同步。 */
  function toHidden(src) {
    if (src instanceof Uint8Array && src.length === 90) return src;
    const out = new Uint8Array(90);
    if (!src) return out;
    if (typeof src.length === 'number') {
      const n = Math.min(90, src.length);
      for (let i = 0; i < n; i++) out[i] = src[i] ? 1 : 0;
    } else {
      for (const k in src) { const i = +k; if (i >= 0 && i < 90) out[i] = src[k] ? 1 : 0; }
    }
    return out;
  }
  function toLayout(src) {
    if (!src) return null;
    if (src instanceof Int8Array && src.length === 90) return src;
    const out = new Int8Array(90);
    let any = false;
    if (typeof src.length === 'number') {
      const n = Math.min(90, src.length);
      for (let i = 0; i < n; i++) { const v = src[i] | 0; out[i] = v; if (v) any = true; }
    } else {
      for (const k in src) {
        const i = +k;
        if (i < 0 || i >= 90) continue;
        const v = src[k] | 0;
        out[i] = v;
        if (v) any = true;
      }
    }
    return any ? out : null;   // 空表视为「无身份信息」（客户端 / 旁观者）
  }

  /* 随机摆法：帅/将明置；每方 15 个初始点随机分配该方 15 个兵种（Fisher-Yates）
   * randFn 可注入（单测用固定种子），缺省 Math.random */
  function shuffleLayout(randFn) {
    const rnd = randFn || Math.random;
    const layout = new Int8Array(90), hidden = new Uint8Array(90);
    for (const side of [1, -1]) {
      const sqs = [], types = [];
      for (let sq = 0; sq < 90; sq++) {
        const p = START_ROLE[sq];
        if (!p || Math.sign(p) !== side || Math.abs(p) === K) continue;
        sqs.push(sq);
        types.push(Math.abs(p));
      }
      for (let i = types.length - 1; i > 0; i--) {          // Fisher-Yates
        const j = (rnd() * (i + 1)) | 0;
        const t = types[i]; types[i] = types[j]; types[j] = t;
      }
      sqs.forEach((sq, i) => { layout[sq] = types[i] * side; hidden[sq] = 1; });
    }
    return { layout, hidden };
  }

  /* fen 为有效棋面（暗子按占位角色呈现、明子为真实身份）；hidden/layout 可缺省/为 JSON 对象 */
  function stateFromJieqi(fen, hiddenArr, layoutArr) {
    const st = XQ.stateFromFEN(fen);
    st.jq = {
      hidden: toHidden(hiddenArr),
      layout: toLayout(layoutArr),
      idlePlies: 0,
      undo: [],
    };
    return st;
  }

  /* 走法生成：以 rules.js 的 genMoves 为蓝本。
   * 棋子类型：暗子取 START_ROLE[sq]（占位角色），明子取真实身份 st.board[sq]；
   * 仕/相只在明置时放宽（明仕出宫、明相过河，塞象眼照旧）。 */
  function genMovesJ(st, out, capOnly) {
    const b = st.board, hidden = st.jq.hidden, turnRed = st.turn === RED;
    let n = 0;
    for (let sq = 0; sq < 90; sq++) {
      const p = b[sq];
      if (p === 0 || (p > 0) !== turnRed) continue;
      const dark = !!hidden[sq];
      const role = dark ? START_ROLE[sq] : p;
      if (!role) continue;                    // 防御：暗子只应在初始点上
      const red = p > 0;
      const t = role > 0 ? role : -role;
      const r = (sq / 9) | 0, c = sq % 9;

      switch (t) {
        case K: {
          const rMin = red ? 7 : 0, rMax = rMin + 2;
          for (let d = 0; d < 4; d++) {
            const rr = r + DIRS[d][0], cc = c + DIRS[d][1];
            if (rr < rMin || rr > rMax || cc < 3 || cc > 5) continue;
            const q = b[rr * 9 + cc];
            if (q === 0 || (q > 0) !== red) { if (!capOnly || q !== 0) out[n++] = (sq << 7) | (rr * 9 + cc); }
          }
          // 白脸将：沿列越子直「吃」对方将（用于判定照面局面非法）
          const dr = red ? -1 : 1;
          let rr = r + dr;
          while (rr >= 0 && rr <= 9 && b[rr * 9 + c] === 0) rr += dr;
          if (rr >= 0 && rr <= 9 && b[rr * 9 + c] === (red ? -K : K)) out[n++] = (sq << 7) | (rr * 9 + c);
          break;
        }
        case A: {
          if (dark) {   // 暗仕：仍限九宫斜一步
            const rMin = red ? 7 : 0, rMax = rMin + 2;
            for (let d = 0; d < 4; d++) {
              const rr = r + DIAG[d][0], cc = c + DIAG[d][1];
              if (rr < rMin || rr > rMax || cc < 3 || cc > 5) continue;
              const q = b[rr * 9 + cc];
              if (q === 0 || (q > 0) !== red) { if (!capOnly || q !== 0) out[n++] = (sq << 7) | (rr * 9 + cc); }
            }
          } else {      // 明仕：可出九宫，斜一步任意位置
            for (let d = 0; d < 4; d++) {
              const rr = r + DIAG[d][0], cc = c + DIAG[d][1];
              if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
              const q = b[rr * 9 + cc];
              if (q === 0 || (q > 0) !== red) { if (!capOnly || q !== 0) out[n++] = (sq << 7) | (rr * 9 + cc); }
            }
          }
          break;
        }
        case B: {
          for (let d = 0; d < 4; d++) {
            const rr = r + DIAG[d][0] * 2, cc = c + DIAG[d][1] * 2;
            if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
            if (dark && (red ? rr < 5 : rr > 4)) continue;                       // 暗相不过河；明相可过河
            if (b[(r + DIAG[d][0]) * 9 + c + DIAG[d][1]] !== 0) continue;        // 塞象眼（明暗都算）
            const q = b[rr * 9 + cc];
            if (q === 0 || (q > 0) !== red) { if (!capOnly || q !== 0) out[n++] = (sq << 7) | (rr * 9 + cc); }
          }
          break;
        }
        case N: {
          for (let d = 0; d < 8; d++) {
            const dr = KNIGHT[d][0], dc = KNIGHT[d][1];
            const rr = r + dr, cc = c + dc;
            if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
            const legR = Math.abs(dr) === 2 ? r + dr / 2 : r;   // 蹩马腿
            const legC = Math.abs(dr) === 2 ? c : c + dc / 2;
            if (b[legR * 9 + legC] !== 0) continue;
            const q = b[rr * 9 + cc];
            if (q === 0 || (q > 0) !== red) { if (!capOnly || q !== 0) out[n++] = (sq << 7) | (rr * 9 + cc); }
          }
          break;
        }
        case R: {
          for (let d = 0; d < 4; d++) {
            const dr = DIRS[d][0], dc = DIRS[d][1];
            let rr = r + dr, cc = c + dc;
            while (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 8) {
              const q = b[rr * 9 + cc];
              if (q === 0) { if (!capOnly) out[n++] = (sq << 7) | (rr * 9 + cc); }
              else { if ((q > 0) !== red) out[n++] = (sq << 7) | (rr * 9 + cc); break; }
              rr += dr; cc += dc;
            }
          }
          break;
        }
        case C: {
          for (let d = 0; d < 4; d++) {
            const dr = DIRS[d][0], dc = DIRS[d][1];
            let rr = r + dr, cc = c + dc, screen = false;
            while (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 8) {
              const q = b[rr * 9 + cc];
              if (screen) {
                if (q !== 0) { if ((q > 0) !== red) out[n++] = (sq << 7) | (rr * 9 + cc); break; }
              } else if (q !== 0) screen = true;   // 炮架
              else if (!capOnly) out[n++] = (sq << 7) | (rr * 9 + cc);
              rr += dr; cc += dc;
            }
          }
          break;
        }
        case P: {
          const fr = r + (red ? -1 : 1);
          if (fr >= 0 && fr <= 9) {
            const q = b[fr * 9 + c];
            if (q === 0 || (q > 0) !== red) { if (!capOnly || q !== 0) out[n++] = (sq << 7) | (fr * 9 + c); }
          }
          if (red ? r <= 4 : r >= 5) {   // 过河兵可横走
            for (let dc = -1; dc <= 1; dc += 2) {
              const cc = c + dc;
              if (cc < 0 || cc > 8) continue;
              const q = b[r * 9 + cc];
              if (q === 0 || (q > 0) !== red) { if (!capOnly || q !== 0) out[n++] = (sq << 7) | (r * 9 + cc); }
            }
          }
          break;
        }
      }
    }
    return n;
  }

  const SCRATCH = new Int32Array(256);

  /* 将帅照面（st.kings 缺失时跳过） */
  function facingJ(st) {
    if (!st.kings) return false;
    return XQ.kingsFacing(st.board, st.kings[0], st.kings[1]);
  }

  /* sq 是否被 byRed 一方攻击。先复用 rules.js 的 attackedBy（车/炮/马/兵），
   * 再补仕/相：标准象棋里仕不出宫、相不过河，不会攻击到敌将，故 rules.js 不查；
   * 揭棋明仕可出宫、明相可过河，必须补判，否则「明仕/明相将军」会被漏掉。 */
  function attackedByJ(st, sq, byRed) {
    const b = st.board, hidden = st.jq.hidden;
    if (XQ.attackedBy(b, sq, byRed)) return true;
    const r = (sq / 9) | 0, c = sq % 9;
    // 仕/士：斜一步（暗仕只限九宫内）
    for (let d = 0; d < 4; d++) {
      const rr = r + DIAG[d][0], cc = c + DIAG[d][1];
      if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
      const p = b[rr * 9 + cc];
      if (p === 0 || (p > 0) !== byRed || (p > 0 ? p : -p) !== A) continue;
      if (!hidden[rr * 9 + cc]) return true;
      if (c >= 3 && c <= 5 && (byRed ? r >= 7 : r <= 2)) return true;   // 暗仕：落点须在己方九宫
    }
    // 相/象：斜二步（塞眼；暗相不过河）
    for (let d = 0; d < 4; d++) {
      const rr = r + DIAG[d][0] * 2, cc = c + DIAG[d][1] * 2;
      if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
      const p = b[rr * 9 + cc];
      if (p === 0 || (p > 0) !== byRed || (p > 0 ? p : -p) !== B) continue;
      if (b[(r + DIAG[d][0]) * 9 + c + DIAG[d][1]] !== 0) continue;     // 塞象眼
      if (!hidden[rr * 9 + cc]) return true;
      if (byRed ? r >= 5 : r <= 4) return true;                         // 暗相：落点须在己方半场
    }
    return false;
  }

  /* 揭棋的将军判定（含白脸将） */
  function inCheckJ(st, color) {
    const kSq = color === RED ? st.kings[0] : st.kings[1];
    if (attackedByJ(st, kSq, color !== RED)) return true;
    return facingJ(st);
  }

  /* 揭棋合法着法：按角色/真实身份生成后，逐着 makeJ/unmakeJ 过滤送将与亮将 */
  function legalMovesJ(st) {
    const n = genMovesJ(st, SCRATCH, false);
    const mover = st.turn, res = [];
    for (let i = 0; i < n; i++) {
      const m = SCRATCH[i];
      const capP = st.board[m & 127];
      if (capP === K || capP === -K) continue;   // 规则 5.4：合法对局不允许实际吃将
      makeJ(st, m);
      const ok = !inCheckJ(st, mover) && !facingJ(st);
      unmakeJ(st);
      if (ok) res.push(m);
    }
    return res;
  }

  /* 走子：暗子落点翻开为真实兵种；返回 {cap, flip}。
   * jq.undo 独立栈记录撤销信息（不碰 rules.js 的 histM 历史）。
   * idlePlies：吃子或翻子清零，否则 +1。 */
  function makeJ(st, m) {
    const from = m >>> 7, to = m & 127, b = st.board, jq = st.jq;
    const mover = b[from], cap = b[to];
    const hidFromBefore = jq.hidden[from], hidToBefore = jq.hidden[to];
    const idleBefore = jq.idlePlies;
    b[to] = mover; b[from] = 0;
    if (mover === K) st.kings[0] = to; else if (mover === -K) st.kings[1] = to;
    if (cap === K) st.kings[0] = to; else if (cap === -K) st.kings[1] = to;
    let flip = 0;
    if (jq.hidden[from]) {                    // 暗子走到落点立即翻开
      let trueP = jq.layout ? jq.layout[from] : 0;
      if (!trueP || (trueP > 0) !== (mover > 0)) trueP = mover;   // 无身份信息时保留占位角色
      flip = trueP;
      b[to] = flip;
    }
    jq.hidden[from] = 0;
    jq.hidden[to] = 0;                        // 落点永远不再是暗子（明子吃暗子/翻子吃子都一样）
    jq.idlePlies = (cap !== 0 || flip !== 0) ? 0 : jq.idlePlies + 1;
    if (!jq.undo) jq.undo = [];
    jq.undo.push({ m, mover, cap, flip, hidFromBefore, hidToBefore, idleBefore });
    st.turn = -st.turn;
    st.ply++;
    return { cap, flip };
  }

  /* 撤销：完整还原 board/hidden/idlePlies/turn/ply/kings */
  function unmakeJ(st) {
    const jq = st.jq, undo = jq && jq.undo;
    if (!undo || !undo.length) return;
    const u = undo.pop();
    const from = u.m >>> 7, to = u.m & 127, b = st.board;
    b[from] = u.mover;
    b[to] = u.cap;
    if (u.mover === K) st.kings[0] = from; else if (u.mover === -K) st.kings[1] = from;
    if (u.cap === K) st.kings[0] = to; else if (u.cap === -K) st.kings[1] = to;
    jq.hidden[from] = u.hidFromBefore;
    jq.hidden[to] = u.hidToBefore;
    jq.idlePlies = u.idleBefore;
    st.turn = -st.turn;
    st.ply--;
  }

  /* 双方是否只剩将帅 */
  function onlyKings(st) {
    const b = st.board;
    for (let sq = 0; sq < 90; sq++) {
      const p = b[sq];
      if (p !== 0 && p !== K && p !== -K) return false;
    }
    return true;
  }

  /* 对局状态：无着法=将死/困毙（负）；40 回合（80 步）无吃无翻=和；仅剩将帅=和 */
  function statusJ(st) {
    const moves = legalMovesJ(st);
    if (!moves.length) {
      const side = st.turn;
      return { over: true, winner: -side, reason: inCheckJ(st, side) ? 'checkmate' : 'stalemate' };
    }
    if (st.jq.idlePlies >= 80) return { over: true, winner: 0, reason: 'sixty' };
    if (onlyKings(st)) return { over: true, winner: 0, reason: 'bare' };
    return { over: false };
  }

  return {
    START_ROLE, shuffleLayout, stateFromJieqi,
    genMovesJ, legalMovesJ, makeJ, unmakeJ, statusJ,
    attackedByJ, inCheckJ,
    fenOfJ: (st) => XQ.toFEN(st),
    moveToChineseJ: (st, m) => XQ.moveToChinese(st, m),
    roleOf: (sq) => START_ROLE[sq],
  };
});

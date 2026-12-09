/* app.js — 主控制器：大厅 / 人机 / 联机 / 残局闯关四场景
 */
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const XQ = root.XQ, XQJ = root.XQJ, FX = root.FX, SFX = root.SFX, Stats = root.Stats;

  /* ---------- 全局状态 ---------- */
  const G = {
    mode: 'lobby',          // lobby | pve | pvp | endgame
    gameType: 'chess',      // chess | jieqi（揭棋复用 pve/pvp 模式）
    jq: null,               // 揭棋本机真相：{hidden, layout, know, knowStack}（PVE 持有；hidden 与 st.jq.hidden 同一份）
    pendingGameType: null,  // 揭棋入口点「联机对战」时置 'jieqi'，联机流程（Task 5）消费
    st: XQ.stateFromFEN(XQ.START_FEN),
    mySeat: 1,              // 1红 -1黑（人机模式下我的执子）
    aiSeat: -1,
    aiLevel: 2,
    egLevel: 1,             // 残局关卡 id
    notations: [],
    offlineLog: [],        // 线下模式逐着记录（着法/吃子/将军/FEN 快照）
    offlineFinalFEN: null,
    over: false,
    result: null,
    lastMove: null,
    net: null,              // Net 实例
    netRoom: null,
    myName: localStorage.getItem('xq-name') || '',
    avatar: localStorage.getItem('xq-avatar') || '',   // 头像 emoji（未登录/老用户为空，渲染时兜底 🧑）
    myAvatar: localStorage.getItem('xq-avatar') || '', // 联机我的头像 emoji
    oppAvatar: '',          // 联机对方头像 emoji
    thinkToken: 0,          // 作废中的 AI 计算
    jqAIEpoch: 0,           // 揭棋 PIMC 采样批次代号（悔棋/重开时作废旧批次）
    suggestToken: 0,        // 作废中的线下支招计算
    pendingConfirm: null,   // 'draw' | 'undo' | 'pause'
    clocks: { red: 900000, black: 900000 },
    clockTimer: null,
    clockWarned: false,
    roomStatus: 'lobby',    // 联机房间状态：waiting | readying | playing | over
    resumingRoom: false,    // 当前是「暂停恢复」房（准备按钮文案改成「继续对局」）
  };

  const board = new Board($('board'));

  /* 手机/窄屏：棋盘整体缩放（点击坐标按缩放后的 rect 归一化，天然兼容）
   * 桌面矮屏（如 1366×768 / 1280×720）再按可用高度缩放，保证上下玩家卡（头像/昵称/计时）不被裁出视口 */
  const BOARD_W = 604, BOARD_H = 668, CARD_W = 608;
  function fitBoard() {
    const wrap = document.getElementById('board-wrap');
    const scaleEl = document.getElementById('board-scale');
    const col = document.getElementById('board-col');
    if (!wrap || !scaleEl || !col) return;
    const cards = col.querySelectorAll('.player-card');
    /* 先还原到自然尺寸，再统一计算宽/高两个方向的缩放 */
    scaleEl.style.transform = '';
    scaleEl.style.transformOrigin = 'top left';
    wrap.style.width = '';
    wrap.style.height = '';
    cards.forEach((c) => { c.style.width = ''; });
    const sW = window.innerWidth < 660 ? Math.min(1, (window.innerWidth - 14) / BOARD_W) : 1;
    let sH = 1;
    const scene = document.getElementById('scene-game');
    if (scene && scene.classList.contains('active')) {
      const cs = getComputedStyle(scene);
      const colCs = getComputedStyle(col);
      let cardH = 0;
      cards.forEach((c) => { cardH += c.getBoundingClientRect().height; });
      const gaps = (parseFloat(colCs.rowGap) || 0) * Math.max(0, col.children.length - 1);
      const availH = scene.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - cardH - gaps;
      if (availH > 0) sH = Math.min(1, availH / BOARD_H);
    }
    const s = Math.min(sW, sH);
    if (s < 1) {
      scaleEl.style.transform = 'scale(' + s + ')';
      wrap.style.width = Math.round(BOARD_W * s) + 'px';
      wrap.style.height = Math.round(BOARD_H * s) + 'px';
      cards.forEach((c) => { c.style.width = Math.round(CARD_W * s) + 'px'; });
    }
  }
  window.addEventListener('resize', fitBoard);
  window.addEventListener('orientationchange', fitBoard);

  /* ---------- 工具 ---------- */
  function showScene(name) {
    document.querySelectorAll('.scene').forEach(s => s.classList.remove('active'));
    $(name === 'lobby' ? 'scene-lobby' : 'scene-game').classList.add('active');
    $('btn-back').style.display = name === 'lobby' ? 'none' : '';
    setTimeout(fitBoard, 0);
    const jq = name === 'game' && G.gameType === 'jieqi';
    /* 联机模式不显示「支招」按钮（支招走 H 快捷键，见 pvpHint；其他模式保留按钮）；
     * 揭棋不显示支招/沙盘（H 键支招走本机全知流程） */
    $('btn-hint').style.display = (name === 'game' && (G.mode === 'pvp' || jq)) ? 'none' : '';
    $('btn-sandbox').style.display = jq ? 'none' : '';
    /* 揭棋不能悔棋（翻子信息不可回滚）：人机与联机都隐藏按钮 */
    $('btn-undo').style.display = jq ? 'none' : '';
    /* 揭棋不显示线下辅助面板，但「📜 历史对局」规格要求保持可见（独立入口） */
    $('btn-history-jq').style.display = jq ? '' : 'none';
    /* 「暂停」只在联机对局里出现（人机/线下/残局没有可恢复的对手） */
    $('btn-pause').style.display = (name === 'game' && G.mode === 'pvp') ? '' : 'none';
    /* 人机互动条：人机与残局显示（本地播放特效）；联机用左侧聊天面板里的那套 */
    $('ai-action-panel').style.display = (name === 'game' && (G.mode === 'pve' || G.mode === 'endgame')) ? '' : 'none';
    $('mode-tag').textContent = name === 'lobby' ? '大厅'
      : (G.mode === 'pve' ? (G.gameType === 'jieqi' ? '揭棋 · 人机' : '人机对战')
        : G.mode === 'endgame' ? '残局闯关'
        : G.mode === 'offline' ? '线下对战'
        : (G.gameType === 'jieqi' ? '局域网联机 · 揭棋' : '局域网联机'));
    if (name === 'lobby') renderMyGames();
  }

  /* 联机聊天列：面板显隐时同步整列（非联机模式整列收起，不占宽度/列间距） */
  function setChatVisible(show) {
    $('chat-panel').style.display = show ? '' : 'none';
    $('chat-col').classList.toggle('off', !show);
  }

  function fmtClock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return String((s / 60) | 0).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function setPlayerCards() {
    // 我在下方：显示我的执子
    const myRed = G.mySeat === 1;
    $('me-card').className = 'panel player-card ' + (myRed ? 'red' : 'black');
    $('opp-card').className = 'panel player-card ' + (myRed ? 'black' : 'red');
    const pvp = G.mode === 'pvp';
    $('me-avatar').textContent = pvp ? (G.myAvatar || '🧑') : (myRed ? '帅' : '将');
    $('opp-avatar').textContent = pvp ? (G.oppAvatar || '🧑') : (myRed ? '将' : '帅');
  }

  function updatePlayerInfo() {
    if (G.mode === 'pve' || G.mode === 'endgame') {
      const jq = G.gameType === 'jieqi';
      const lvName = jq ? (JIEQI_LEVELS[G.aiLevel] || JIEQI_LEVELS[2]).name : Engine.LEVELS[G.aiLevel].name;
      $('me-name').textContent = '你' + (G.mySeat === 1 ? '（红）' : '（黑）');
      $('me-sub').textContent = '执' + (G.mySeat === 1 ? '红先行' : '黑后行') + (jq ? ' · 暗子落子揭晓' : '');
      $('opp-name').textContent = 'AI · ' + lvName;
      $('opp-sub').textContent = '棋力：' + '★'.repeat(G.aiLevel) + '☆'.repeat((jq ? 3 : 5) - G.aiLevel) + (jq ? ' · 揭棋' : '');
      $('me-clock').textContent = '∞';
      $('opp-clock').textContent = '∞';
    } else if (G.mode === 'offline') {
      $('me-name').textContent = '你' + (G.mySeat === 1 ? '（红）' : '（黑）');
      $('me-sub').textContent = '执' + (G.mySeat === 1 ? '红先行' : '黑后行') + ' · AI 全力支招';
      $('opp-name').textContent = '线下对手';
      $('opp-sub').textContent = '真实棋友 · 录入其着法';
      $('me-clock').textContent = '∞';
      $('opp-clock').textContent = '∞';
    } else if (G.mode === 'pvp') {
      $('me-name').textContent = (G.myName || '你') + (G.mySeat === 1 ? '（红）' : '（黑）');
    }
  }

  function renderNotation() {
    const el = $('notation');
    if (!G.notations.length) { el.innerHTML = '<div class="no-move">对局尚未开始</div>'; return; }
    let html = '';
    for (let i = 0; i < G.notations.length; i += 2) {
      const n = i / 2 + 1;
      const red = G.notations[i], black = G.notations[i + 1] || '';
      const isLastRed = i === G.notations.length - 1;
      const isLastBlack = i + 1 === G.notations.length - 1;
      html += `<span class="mv${isLastRed ? ' last' : ''}">${n}. ${red}</span>` +
        (black ? `<span class="mv${isLastBlack ? ' last' : ''}">${black}</span>` : '');
    }
    el.innerHTML = html;
    el.scrollTop = el.scrollHeight;
  }

  function refreshClocks() {
    const myRed = G.mySeat === 1;
    const meC = myRed ? G.clocks.red : G.clocks.black;
    const opC = myRed ? G.clocks.black : G.clocks.red;
    const noClock = G.mode === 'pve' || G.mode === 'endgame' || G.mode === 'offline';
    $('me-clock').textContent = noClock ? '∞' : fmtClock(meC);
    $('opp-clock').textContent = noClock ? '∞' : fmtClock(opC);
    $('me-clock').classList.toggle('low', G.mode === 'pvp' && meC < 30000);
    $('opp-clock').classList.toggle('low', G.mode === 'pvp' && opC < 30000);
    const turnRed = G.st.turn === 1;
    $('me-clock').classList.toggle('active', (turnRed === myRed) && !G.over);
    $('opp-clock').classList.toggle('active', (turnRed !== myRed) && !G.over);
  }

  function redraw(moveOpts) {
    const jq = G.gameType === 'jieqi' && G.st.jq;
    const checkSq = (jq ? XQJ.inCheckJ(G.st, G.st.turn) : XQ.inCheck(G.st, G.st.turn))
      ? (G.st.turn === 1 ? G.st.kings[0] : G.st.kings[1]) : null;
    board.setState(G.st, Object.assign({
      flipped: G.mySeat === -1,
      checkSquare: checkSq,
      lastMove: G.lastMove,
      // 接线契约：必须传 st.jq.hidden 这一份活数组（makeJ 翻子就地改写，渲染才能同步）
      hidden: jq ? G.st.jq.hidden : null,
    }, moveOpts || {}));
    renderEaten();
  }

  /* ---------- 揭棋吃子区（JJ 式）：我吃的暗子显示真实身份；我的暗子被吃只显示背面 ---------- */
  function renderEaten() {
    const bar = $('eaten-bar');
    if (!bar) return;
    const show = G.gameType === 'jieqi' && (G.mode === 'pve' || G.mode === 'pvp');
    if (!show) { bar.style.display = 'none'; bar.dataset.sig = ''; return; }
    bar.style.display = 'flex';
    const e = G.eatenJq || { mine: [], opp: [] };
    const sig = JSON.stringify(e);
    if (bar.dataset.sig === sig) return;
    bar.dataset.sig = sig;
    fillEaten($('eaten-mine'), e.mine);
    fillEaten($('eaten-opp'), e.opp);
  }
  function fillEaten(box, list) {
    if (!box) return;
    box.innerHTML = '';
    (list || []).forEach((it) => {
      const d = document.createElement('span');
      d.className = 'eaten-piece' + (it.dark ? ' dark' : '') + (it.piece < 0 ? ' black' : '');
      if (!it.dark) d.textContent = XQ.pieceChar(it.piece);
      d.title = it.dark ? '暗子（身份未知）' : XQ.pieceChar(it.piece);
      box.appendChild(d);
    });
  }

  /* ---------- 对局流程 ---------- */
  function resetGame() {
    G.gameType = 'chess';
    G.jq = null;
    hideJieqiPeek();
    G.st = XQ.stateFromFEN(XQ.START_FEN);
    G.notations = [];
    G.rep = [];   // 重复局面/长将记录（每局重置）
    G.over = false; G.result = null; G.lastMove = null; G.mateType = null;
    G.clocks = { red: 900000, black: 900000 };
    G.clockWarned = false;
    FX.clear();
    ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
    $('ai-thinking').classList.remove('on');
    hideConfirm();
    redraw();
    renderNotation();
    refreshClocks();
    maybeAI();
  }

  /* 走一步（本地状态 + UI 反馈）。返回是否成功 */
  function applyMove(from, to, opts) {
    opts = opts || {};
    const m = XQ.encode(from, to);
    const jq = G.gameType === 'jieqi' && G.st && G.st.jq;
    const legal = jq ? XQJ.legalMovesJ(G.st) : XQ.legalMoves(G.st);
    if (!legal.includes(m)) return false;
    // 记谱必须取「走子前」局面（make 之后 turn/棋盘已变）
    const notation = jq ? XQJ.moveToChineseJ(G.st, m) : XQ.moveToChinese(G.st, m);
    const cap = G.st.board[to];
    let capWasDark = false, capTrue = 0;   // 揭棋吃子区：被吃的是否暗子 / 真实身份
    const mover = (G.st.turn === G.mySeat) ? 'me' : 'opp';
    const fenBefore = (G.mode === 'offline') ? XQ.toFEN(G.st) : null;
    const pieceChar = (G.mode === 'offline') ? XQ.pieceChar(G.st.board[from]) : '';
    let flip = 0;
    const sideBefore = G.st.turn;   // make 前记下走子方（重复局面/长将记录要用）
    if (jq) {
      /* 揭棋：走子前先记下暗置信息，供 AI 知识集（翻出的身份公开 / 吃暗子的身份只有吃方知道） */
      const know = G.jq && G.jq.know;
      const preHiddenFrom = G.st.jq.hidden[from], preHiddenTo = G.st.jq.hidden[to];
      const preCapTrue = preHiddenTo ? ((G.jq && G.jq.layout && G.jq.layout[to]) || G.st.board[to]) : 0;
      capWasDark = !!preHiddenTo;
      capTrue = preHiddenTo ? preCapTrue : cap;
      const moverSide = sideBefore;
      if (know) G.jq.knowStack.push(jieqiKnowSnapshot(know));
      const r = XQJ.makeJ(G.st, m);
      flip = r.flip;
      if (know) jieqiRecordKnowledge(know, moverSide, preHiddenFrom, preHiddenTo, preCapTrue, flip);
      /* 玩家吃暗子：被吃暗子的真实身份只告知吃方（PVE 聊天面板不可见，用 toast 提示；
       * AI 吃子的身份已记入 AI 知识集，不打扰玩家） */
      if (preHiddenTo && preCapTrue && moverSide === G.mySeat) {
        setTimeout(() => showHintToast('🎯 你吃掉了暗子：<b>' + XQ.pieceChar(preCapTrue) + '</b>', 6000), 260);
      }
    } else {
      XQ.make(G.st, m);
    }
    G.notations.push(notation);
    G.lastMove = { from, to };

    const checkedNow = jq ? XQJ.inCheckJ(G.st, G.st.turn) : XQ.inCheck(G.st, G.st.turn);
    const st1 = jq ? XQJ.statusJ(G.st) : XQ.status(G.st);
    const checked = st1.over ? false : checkedNow;
    /* 重复局面/长将（本地人机/线下；联机由服务端权威判定）：同一局面第三次出现，
     * 长将方判负，否则判和。将死/困毙优先，所以只在 st1 未结束时裁决。 */
    let repVerdict = null;
    if (G.mode !== 'pvp') {
      if (!G.rep) G.rep = [];
      const repKey = jq
        ? XQ.toFEN(G.st) + '|' + G.st.jq.hidden.join('') + '|' + G.st.turn
        : XQ.toFEN(G.st) + '|' + G.st.turn;
      G.rep.push({ key: repKey, mover: sideBefore, checked: checkedNow });
      if (!st1.over) repVerdict = XQ.repVerdict(G.rep);
    }
    if (G.mode === 'offline') {
      G.offlineLog.push({
        ply: G.notations.length, mover, notation, fenBefore, from, to,
        cap: cap || 0, piece: pieceChar, checked: !!checked,
      });
    }
    /* 揭棋吃子区：自己吃的暗子显示真实身份；自己暗子被对方吃掉只记「暗」不记身份 */
    if (cap !== 0 && jq) {
      if (!G.eatenJq) G.eatenJq = { mine: [], opp: [] };
      if (sideBefore === G.mySeat) G.eatenJq.mine.push({ piece: capTrue, dark: false });
      else G.eatenJq.opp.push(capWasDark ? { piece: 0, dark: true } : { piece: cap, dark: false });
    }
    /* 人机：吃子后 AI 偶尔点评（玩家吃子夸「好棋」，AI 吃子说「承让」） */
    if (cap !== 0 && (G.mode === 'pve' || G.mode === 'endgame')) {
      aiMaybeTalk(sideBefore === G.mySeat ? 'praise' : 'boast');
    }
    redraw({ animate: true, captured: cap });
    if (flip) setTimeout(() => board.flashFlip(to), 220);   // 金环必须在本着唯一一次 animate setState 之后
    clearJieqiHintUI();   // 走子后收起支招箭头 / 看子水印 / 「支招中」提示（普通象棋也清箭头）

    // 音效与特效
    const toXY = board.xy(to);
    FX.ripple(toXY);
    if (cap !== 0) setTimeout(() => FX.slash(board.xy(to)), 130);
    SFX.S.drop();
    if (flip) setTimeout(() => SFX.S.flip(), 230);          // 揭棋翻子声（与金环同步）
    if (cap !== 0) setTimeout(() => SFX.S.capture(), 140);
    if (cap !== 0 && jq) setTimeout(() => FX.eatWord(toXY), 180);   // 揭棋吃子「吃」大字
    if (st1.over) {
      finishGame(st1.winner, st1.reason, (st1.reason === 'checkmate' && !jq) ? XQ.detectMateType(G.st) : null);
    } else if (repVerdict) {
      finishGame(repVerdict.winner, repVerdict.reason, null);
    } else if (checked) {
      setTimeout(() => { FX.banner('将军！', { cls: 'check' }); SFX.S.check(); }, 260);
      setTimeout(() => SFX.voice('将军'), 640);
    }
    renderNotation();
    refreshClocks();
    return true;
  }

  function finishGame(winner, reason, mateType) {
    if (G.over && G.result) return;   // 防重复结算
    G.over = true;
    G.result = { winner, reason };
    G.mateType = mateType || null;
    if (G.mode === 'offline') G.offlineFinalFEN = XQ.toFEN(G.st);
    // 结束后更新界面状态：禁用操作、房间提示、系统消息
    ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = true);
    if (G.mode === 'offline') $('btn-undo').disabled = false;   // 线下：终局后仍可悔棋继续走
    $('room-code-hint').textContent = '对局已结束';
    $('opp-sub').textContent = '对局结束';
    $('me-sub').textContent = '对局结束';
    const myWin = winner === G.mySeat;

    // 战绩统计
    try {
      if (G.mode === 'pve') {
        if (G.gameType === 'jieqi') Stats.recordJieqi(G.myName, G.aiLevel, winner === 0 ? 'draw' : myWin);
        else Stats.recordPve(G.myName, G.aiLevel, myWin);
      }
      else if (G.mode === 'pvp') {
        if (G.gameType === 'jieqi') Stats.recordJieqi(G.myName, 0, winner === 0 ? 'draw' : myWin);
        else Stats.recordPvp(G.myName, myWin ? 'win' : (winner === 0 ? 'draw' : 'lose'));
      }
      else if (G.mode === 'endgame') Stats.recordEndgame(G.myName, G.egLevel, myWin);
    } catch (e) {}

    // 结算面板操作按钮
    const buttons = [];
    if (G.mode === 'pvp') {
      buttons.push({
        text: '⚔ 再来一局', primary: true,
        onClick: () => {
          SFX.S.click();
          if (G.net && G.net.connected) {
            G.net.send({ t: 'rematch' });
            chatSys('已请求再来一局，等待对方确认…');
          }
        },
      });
    } else if (G.mode === 'endgame') {
      buttons.push({
        text: '🔁 重试本关', primary: true,
        onClick: () => { SFX.S.click(); startEndgame(G.egLevel); },
      });
      const next = G.egLevel + 1;
      if (myWin && root.ENDGAMES.get(next)) {
        buttons.push({
          text: '➡ 下一关', primary: true,
          onClick: () => { SFX.S.click(); startEndgame(next); },
        });
      }
    } else if (G.mode === 'offline') {
      /* 模拟对弈不设死局：赢了也能悔掉这步换个走法接着下 */
      buttons.push({
        text: '↩ 悔棋继续走', primary: true,
        onClick: () => { undoOfflinePly(); },
      });
      buttons.push({
        text: '📊 复盘分析',
        onClick: () => { SFX.S.click(); offlineReview(); },
      });
      buttons.push({
        text: '⚔ 再来一局',
        onClick: () => { SFX.S.click(); startOffline(G.mySeat); },
      });
    } else {
      buttons.push({
        text: '⚔ 再来一局', primary: true,
        onClick: () => {
          SFX.S.click();
          if (G.gameType === 'jieqi') startJieqiPve(G.mySeat, G.aiLevel);
          else resetGame();
        },
      });
    }
    buttons.push({
      text: '🏠 返回大厅',
      onClick: () => { SFX.S.click(); $('btn-back').click(); },
    });

    // 揭棋的「六十回合」含翻子在内不计，文案说明无吃子也无翻子（普通象棋不改）
    const subText = (reason === 'sixty' && G.gameType === 'jieqi') ? '四十回合无吃子无翻子' : null;
    setTimeout(() => {
      if (reason === 'checkmate') {
        // 绝杀全屏演出（按杀法分类：重炮！！/ 马后炮！！…）
        SFX.S.mate();
        FX.mate(winner, mateType);
        setTimeout(() => SFX.voice(mateType || '绝杀'), 700);   // 鼓声后播报杀法名
        if (mateType) FX.banner(mateType + '！！', { cls: 'check', hold: 1400 });
        setTimeout(() => FX.result(winner, reason, mateType, buttons, subText), 2000);
        setTimeout(() => (myWin ? SFX.S.win() : SFX.S.lose()), 2000);
      } else {
        FX.result(winner, reason, null, buttons, subText);
        if (reason === 'stalemate') {
          FX.banner('困毙', { hold: 1200 });
          setTimeout(() => SFX.voice('困毙'), 600);   // 等胜负音效播一段后再读，避免叠
        }
        myWin ? SFX.S.win() : SFX.S.lose();
      }
    }, 450);
    /* 结算庆祝：赢棋放烟花、输棋飘落叶（和棋不放；绝杀等 2 秒演出结束后再放） */
    if (winner !== 0) {
      setTimeout(() => { if (myWin) FX.fireworks(); else FX.leaves(); }, reason === 'checkmate' ? 2600 : 900);
    }
    /* 人机：AI 输了说「哎呀」，赢了说「承让」（气泡在 AI 头像旁） */
    if ((G.mode === 'pve' || G.mode === 'endgame') && winner !== 0) {
      setTimeout(() => {
        if (myWin) { FX.cheer('opp', '哎呀！'); SFX.voice('哎呀'); }
        else { FX.cheer('opp', '承让！'); SFX.voice('承让'); }
      }, reason === 'checkmate' ? 2500 : 1200);
    }
    refreshClocks();
  }

  /* ---------- 人机 ---------- */
  function aiWorkerCall(state, level, timeMs, maxDepth, useBook) {
    return new Promise((resolve, reject) => {
      const w = new Worker('/js/engine-worker.js');
      const token = ++G.thinkToken;   // 每次调用都取新号
      w.onmessage = (e) => {
        w.terminate();
        e.data.ok ? resolve(e.data.result) : reject(new Error(e.data.error));
      };
      w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'AI 出错')); };
      w.postMessage({ fen: XQ.toFEN(state), level, id: token, timeMs: timeMs || undefined, noBook: !useBook, maxDepth: maxDepth || undefined });
    });
  }

  async function maybeAI() {
    if ((G.mode !== 'pve' && G.mode !== 'endgame') || G.over) return;
    if (G.st.turn !== G.aiSeat) return;
    $('ai-thinking').classList.add('on');
    board.locked = true;
    try {
      const r = await aiWorkerCall(G.st, G.aiLevel);
      if ((G.mode !== 'pve' && G.mode !== 'endgame') || G.over || G.st.turn !== G.aiSeat) {
        // 局面已变（悔棋/重开/换关）：复位界面状态再退出
        $('ai-thinking').classList.remove('on');
        board.locked = false;
        return;
      }
      $('ai-thinking').classList.remove('on');
      board.locked = false;
      if (!r.move) return;
      applyMove(r.move.from, r.move.to);
      $('ai-info').textContent = r.book ? '开局库' :
        `深度 ${r.depth} · ${r.nodes.toLocaleString()} 节点 · ${(r.ms / 1000).toFixed(1)}s · 评分 ${r.score}`;
    } catch (e) {
      $('ai-thinking').classList.remove('on');
      board.locked = false;
      console.error('AI 出错', e);
    }
  }

  /* ---------- 揭棋人机：三档 PIMC 采样 ---------- */
  const JIEQI_LEVELS = {
    1: { n: 2, time: 800,  depth: 6,  name: '简单' },
    2: { n: 4, time: 1200, depth: 10, name: '普通' },
    3: { n: 6, time: 1600, depth: 14, name: '困难' },
  };
  /* 每方除将帅外的 15 子构成（仕2 相2 马2 车2 炮2 兵5） */
  const JIEQI_COMPOSITION = [2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 7, 7, 7];

  /* AI 知识集快照（悔棋回滚用） */
  function jieqiKnowSnapshot(know) {
    return {
      revealed: { 1: know.revealed[1].slice(), '-1': know.revealed[-1].slice() },
      knownLost: { 1: know.knownLost[1].slice(), '-1': know.knownLost[-1].slice() },
      unknownLost: { 1: know.unknownLost[1], '-1': know.unknownLost[-1] },
    };
  }

  /* 走子后更新 AI 知识集：
   * - 翻开的身份公开（双方都知道）
   * - 吃掉的暗子：只有吃方知道身份；玩家吃到的暗子 AI 只知「少了一个」，不知兵种 */
  function jieqiRecordKnowledge(know, moverSide, preHiddenFrom, preHiddenTo, preCapTrue, flip) {
    if (preHiddenFrom && flip) know.revealed[moverSide].push(Math.abs(flip));
    if (preHiddenTo && preCapTrue) {
      const owner = -moverSide;
      if (moverSide === G.aiSeat) know.knownLost[owner].push(Math.abs(preCapTrue));
      else know.unknownLost[owner]++;
    }
  }

  /* 该方「从未翻开的暗子」剩余兵种池 = 15 子构成 − 已翻出的真实身份 − AI 自己吃掉的暗子。
   * 玩家吃掉的暗子身份 AI 不知道，不在这里扣除（采样时按数量随机剔除）。 */
  function jieqiRemainingPool(know, side) {
    const pool = JIEQI_COMPOSITION.slice();
    const take = (t) => { const i = pool.indexOf(t); if (i >= 0) pool.splice(i, 1); };
    for (const t of know.revealed[side]) take(t);
    for (const t of know.knownLost[side]) take(t);
    return pool;
  }

  /* 采一个「全明世界」：暗子按 AI 知识池随机分配真实身份，board 全真、无 hidden。
   * 必须新建棋盘数组：绝不能改动 G.st / G.st.jq.hidden。 */
  function sampleWorld(st, jq) {
    const hidden = st.jq.hidden;
    const board = st.board.slice();
    const dark = { 1: [], '-1': [] };
    for (let sq = 0; sq < 90; sq++) {
      if (!hidden[sq]) continue;
      const p = board[sq];
      if (!p) continue;
      dark[p > 0 ? 1 : -1].push(sq);
    }
    for (const side of [1, -1]) {
      const squares = dark[side];
      if (!squares.length) continue;
      const pool = jieqiRemainingPool(jq.know, side);
      // 池里包含「被玩家吃掉、身份未知」的暗子：随机剔除到与当前暗子数一致
      while (pool.length > squares.length) pool.splice((Math.random() * pool.length) | 0, 1);
      // 兜底（知识集与盘面不一致时不应发生）：补随机兵种
      while (pool.length < squares.length) pool.push(JIEQI_COMPOSITION[(Math.random() * JIEQI_COMPOSITION.length) | 0]);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0;
        const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
      }
      squares.forEach((sq, i) => { board[sq] = pool[i] * side; });
    }
    return XQ.stateFromFEN(XQ.toFEN({ board, turn: st.turn }));
  }

  /* 悔棋/重开时作废进行中的采样批次（旧批次返回后不会再落子/解锁新批次） */
  function jieqiAbortAI() {
    G.jqAIEpoch++;
    board.locked = false;
    $('ai-thinking').classList.remove('on');
  }

  async function maybeJieqiAI() {
    if (G.gameType !== 'jieqi' || G.mode !== 'pve' || G.over || !G.jq || !G.st.jq) return;
    if (G.st.turn !== G.aiSeat) return;
    const cfg = JIEQI_LEVELS[G.aiLevel] || JIEQI_LEVELS[2];
    const epoch = ++G.jqAIEpoch;
    const legal = XQJ.legalMovesJ(G.st);
    if (!legal.length) return;
    board.locked = true;
    $('opp-sub').textContent = '🤔 AI 思考中…（' + cfg.n + ' 个采样局面）';
    const votes = new Map();
    try {
      for (let i = 0; i < cfg.n; i++) {
        if (G.jqAIEpoch !== epoch || G.over || G.mode !== 'pve' || G.gameType !== 'jieqi' || G.st.turn !== G.aiSeat) return;
        const sampled = sampleWorld(G.st, G.jq);
        const r = await aiWorkerCall(sampled, 3, cfg.time, cfg.depth, true).catch(() => null);
        if (G.jqAIEpoch !== epoch) return;
        if (!r || !r.move) continue;
        const mv = (r.move.from << 7) | r.move.to;
        if (!legal.includes(mv)) continue;   // 采样世界的着法必须在真实揭棋局面合法
        votes.set(mv, (votes.get(mv) || 0) + 1);
      }
      if (G.jqAIEpoch !== epoch || G.over || G.mode !== 'pve' || G.gameType !== 'jieqi' || G.st.turn !== G.aiSeat) return;
      const legalNow = XQJ.legalMovesJ(G.st);
      if (!legalNow.length) return;
      let pick = null, best = 0;
      for (const [mv, v] of votes) { if (v > best) { best = v; pick = mv; } }   // 票同取先到
      if (pick == null || !legalNow.includes(pick)) {
        /* 全票非法/无票（采样世界与真实暗子分布不符）：先在「真实有效棋面」（暗子=占位角色）
         * 上让内置引擎找标准着法；标准着法 ⊆ 揭棋合法着法，避免 AI 回合退化成纯随机着。 */
        const r = await aiWorkerCall(G.st, 5, 1200, 12).catch(() => null);
        if (G.jqAIEpoch !== epoch || G.over || G.mode !== 'pve' || G.gameType !== 'jieqi' || G.st.turn !== G.aiSeat) return;
        if (r && r.move) {
          const mv = (r.move.from << 7) | r.move.to;
          if (XQJ.legalMovesJ(G.st).includes(mv)) {
            pick = mv;
          }
        }
        if (pick == null) {   // 兜底（引擎也失败/不合法，几乎不触发）：随机合法着
          const ms = XQJ.legalMovesJ(G.st);
          if (!ms.length) return;
          pick = ms[(Math.random() * ms.length) | 0];
        }
      }
      const ok = applyMove(XQ.mFrom(pick), XQ.mTo(pick));
      if (ok && !G.over) setTimeout(() => maybeJieqiAI(), 300);
    } finally {
      if (G.jqAIEpoch === epoch) {
        board.locked = false;
        if (!G.over) updatePlayerInfo();
      }
    }
  }

  /* 开一局人机揭棋：本机持有真实布局（PVE 特有），hidden 与 st.jq.hidden 同一份数组 */
  function startJieqiPve(seat, level) {
    jieqiAbortAI();
    hideJieqiPeek();
    jieqiHintCancel();
    jqPvpMovePending = false;
    G.gameType = 'jieqi';
    G.mode = 'pve';
    G.pendingGameType = null;
    G.mySeat = seat;
    G.aiSeat = -seat;
    G.aiLevel = level || 2;
    const { layout, hidden } = XQJ.shuffleLayout();
    const st = XQJ.stateFromJieqi(XQ.START_FEN, hidden, layout);
    G.jq = {
      hidden: st.jq.hidden,          // 与 st.jq.hidden 同一份活数组（makeJ 翻子就地改写）
      layout: st.jq.layout,
      know: {
        revealed: { 1: [], '-1': [] },     // 各方已翻出的真实身份（公开信息）
        knownLost: { 1: [], '-1': [] },    // 各方被 AI 吃掉的暗子身份（AI 看到）
        unknownLost: { 1: 0, '-1': 0 },    // 各方被玩家吃掉的暗子数（AI 不知兵种）
      },
      knowStack: [],
    };
    G.eatenJq = { mine: [], opp: [] };   // 揭棋吃子区
    G.st = st;
    G.notations = [];
    G.rep = [];   // 重复局面/长将记录（每局重置）
    G.over = false; G.result = null; G.lastMove = null; G.mateType = null;
    G.clocks = { red: 900000, black: 900000 };
    G.clockWarned = false;
    G.thinkToken++; G.suggestToken++;
    FX.clear();
    board.clearHint();
    hideConfirm();
    $('ai-thinking').classList.remove('on');
    $('ai-info').textContent = '';
    hideEvalBar();
    ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
    $('ai-level-panel').style.display = 'none';
    $('offline-panel').style.display = 'none';
    $('net-panel').style.display = 'none';
    setChatVisible(false);
    $('eg-bar').classList.remove('show');
    $('btn-draw').style.display = 'none';
    $('btn-resign').style.display = '';
    $('room-code-hint').textContent = '揭棋 · 人机对战';
    setPlayerCards();
    updatePlayerInfo();
    showScene('game');
    redraw();
    renderNotation();
    refreshClocks();
    setTimeout(() => maybeJieqiAI(), 150);
    setTimeout(() => FX.banner('揭棋开局 · 暗子落子揭晓', { hold: 1100 }), 80);
  }

  /* ---------- 线下对战辅助 ---------- */
  /* 屏幕棋盘 = 实体棋盘的镜像：
   * 对手回合 → 你点击对手的「起点→落点」录入；
   * 你的回合 → AI 自动算出最强着法（金箭头 + 大字记谱），点击你实际走的着法完成录入。 */
  function setOfflineWait() {
    const el = $('offline-status');
    if (!el) return;
    el.className = 'offline-status wait';
    const turnName = G.st.turn === 1 ? '红方' : '黑方';
    el.textContent = '⌨ 对手回合（' + turnName + '）：点击对手的棋子 → 再点落点，录入这步棋';
    $('offline-suggest').innerHTML = '';
  }

  async function offlineSuggest() {
    if (G.mode !== 'offline' || G.over) return;
    if (replayState) return;   // 回放浏览中：不计算不自动走子
    if (G.st.turn !== G.mySeat) { setOfflineWait(); return; }
    const fen = XQ.toFEN(G.st);
    const token = ++G.suggestToken;
    const auto = $('autopilot') && $('autopilot').checked;
    const el = $('offline-status');
    /* 局面重复检测：同一局面已出现过 → 提示用户引擎会主动变着，防“对手来回走/引擎追杀”死循环 */
    const repCount = G.offlineLog.filter(e => e.fenBefore === fen).length;
    const repTip = repCount >= 1 ? '（局面重复第 ' + (repCount + 1) + ' 次，将主动变着避和）' : '';
    el.className = 'offline-status thinking';
    el.innerHTML = '<span class="dots">皮卡鱼 NNUE 正在计算最佳着法' + repTip + '</span>';
    $('offline-suggest').innerHTML = '';
    board.clearHint();
    const stale = () => (G.mode !== 'offline' || G.over || token !== G.suggestToken || XQ.toFEN(G.st) !== fen);
    const show = (from, to, score, depth, engine, isBook, kind, pv) => {
      if (stale()) return;
      if (auto) {
        /* 自动替用户走子（带动画/音效/记谱） */
        const notation = XQ.moveToChinese(G.st, XQ.encode(from, to));
        if (!applyMove(from, to)) { el.textContent = '自动走子失败'; return; }
        board.clearHint();
        if (!G.over) setOfflineWait();
        const sg = $('offline-suggest');
        sg.innerHTML = '';
        const strong = document.createElement('div');
        strong.className = 'offline-suggest-move';
        strong.textContent = '🤖 已替你走：' + notation;
        const detail = document.createElement('div');
        detail.className = 'offline-suggest-detail';
        if (kind === 'mate' && score > 0) {
          detail.textContent = '【' + engine + '】🎯 发现绝杀：' + score + ' 步将死！';
          if (pv && pv.length) {
            const btn = document.createElement('button');
            btn.className = 'sandbox-open-btn';
            btn.textContent = '⚔ 沙盘推演这条杀招';
            btn.onclick = () => { SFX.S.click(); openSandbox(fen, pv, score); };
            sg.appendChild(detail);
            sg.appendChild(btn);
            return;
          }
        } else {
          detail.textContent = '【' + engine + '】深度 ' + depth + ' · 评分 ' + score + ' · 胜率 ' + winRateText(score) + '% — 已照此在实体棋盘落子';
        }
        sg.appendChild(strong);
        sg.appendChild(detail);
        /* 刚替走的一步允许反悔：退回后用户自己点着法，走完自动恢复替走 */
        if (!G.over) {
          const takeBack = document.createElement('button');
          takeBack.className = 'sandbox-open-btn';
          takeBack.textContent = '✋ 不走这步，我自己走';
          takeBack.onclick = () => { SFX.S.click(); takeBackEngineMove(); };
          sg.appendChild(takeBack);
        }
        return;
      }
      board.showHint(from, to, true);
      const notation = XQ.moveToChinese(G.st, XQ.encode(from, to));
      const sg = $('offline-suggest');
      const strong = document.createElement('div');
      strong.className = 'offline-suggest-move';
      if (kind === 'mate' && score > 0) {
        strong.textContent = '🎯 ' + score + ' 步绝杀！';
      } else {
        strong.textContent = '💡 建议走：' + notation;
      }
      const detail = document.createElement('div');
      detail.className = 'offline-suggest-detail';
      if (kind === 'mate' && score > 0) {
        detail.textContent = '【' + engine + '】最佳着法：' + notation + ' — ' + score + ' 步将死对手';
      } else {
        detail.textContent = '【' + engine + '】' + hintScoreText(score) +
          (isBook ? ' · 开局库' : ' · 深度 ' + depth + ' · 评分 ' + score) + ' · 胜率 ' + winRateText(score) + '%';
      }
      sg.appendChild(strong);
      sg.appendChild(detail);
      /* 绝杀检测到 → 沙盘入口 */
      if (kind === 'mate' && pv && pv.length) {
        const btn = document.createElement('button');
        btn.className = 'sandbox-open-btn';
        btn.textContent = '⚔ 沙盘推演这条杀招';
        btn.onclick = () => { SFX.S.click(); openSandbox(fen, pv, score); };
        sg.appendChild(btn);
      }
      el.className = 'offline-status ready';
      el.textContent = '👉 你的回合：照建议走子，并点击你实际选择的着法（先点你的子 → 再点落点）';
    };
    const finish = () => {
      if (stale()) return;
      el.className = 'offline-status ready';
      el.textContent = auto
        ? '⌨ 等待对手走子后录入（他的棋子 → 落点）'
        : '👉 你的回合：照建议走子，并点击你实际选择的着法';
    };
    try {
      // 第一优先：服务器托管的皮卡鱼（NNUE 权重），不可用则静默回退内置引擎
      // 带上整盘着法历史：引擎能识别重复局面（判和），对手来回走同一着时主动变着，不追死循环
      const sqU = (sq) => 'abcdefghi'[sq % 9] + (9 - ((sq / 9) | 0));
      const hist = G.offlineLog.map(e => sqU(e.from) + sqU(e.to));
      let pfOK = false;
      try {
        const resp = await fetch('/api/bestmove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fen, movetime: 2500, hist }),
        });
        if (resp.ok) {
          const j = await resp.json();
          if (j.legal && j.from != null && !stale()) {
            setEvalBar(j.score, j.kind, G.mySeat);
            show(j.from, j.to, j.score, j.depth, '皮卡鱼 NNUE', false, j.kind, j.pv);
            pfOK = true;
            finish();
          }
        }
      } catch (e) { /* 服务器未开/引擎缺失 → 走内置 */ }
      if (pfOK || stale()) return;
      // 回退：内置大师档（本地 Worker）
      el.innerHTML = '<span class="dots">内置引擎正在计算着法</span>';
      const r = await aiWorkerCall(G.st, 5, 5000, 20, true);
      if (stale()) return;
      if (!r || !r.move) { el.textContent = '已无合法着法'; return; }
      setEvalBar(r.score, 'cp', G.mySeat);
      show(r.move.from, r.move.to, r.score, r.depth, '内置引擎', r.book);
      finish();
    } catch (e) {
      if (G.mode !== 'offline') return;
      el.className = 'offline-status';
      el.textContent = 'AI 计算出错，点「💡 支招」重试';
    }
  }

  function afterOfflineMove() {
    if (G.over) return;
    if (G.st.turn === G.mySeat) {
      if (replayState) return;   // 回放浏览中：不打断
      if ($('autopilot').checked && G.autopilotPaused) { showPausedUI(); return; }
      offlineSuggest();
    } else {
      /* 我方着法已录入 → 清掉暂停标记，后续回合自动恢复替走 */
      G.autopilotPaused = false;
      setOfflineWait();
    }
  }

  /* 退回皮卡鱼刚替走的一步，让用户自己点着法；走完后 afterOfflineMove 自动恢复替走 */
  function takeBackEngineMove() {
    if (G.mode !== 'offline' || replayState) return;
    const last = G.offlineLog[G.offlineLog.length - 1];
    if (!last || last.mover !== 'me') return;
    G.suggestToken++;
    XQ.unmake(G.st);
    G.notations.pop();
    G.offlineLog.pop();
    if (G.rep) G.rep.length = Math.min(G.rep.length, G.notations.length);   // 悔棋同步裁掉重复局面记录
    G.over = false; G.result = null; G.lastMove = null; G.mateType = null;
    G.offlineFinalFEN = null;
    FX.clear();
    board.clearHint();
    ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
    G.autopilotPaused = true;   // 轮到我方：暂停自动，等手动落子
    updatePlayerInfo();
    redraw();
    renderNotation();
    refreshClocks();
    showPausedUI('已退回皮卡鱼的着法：点击你的棋子 → 再点落点，自己走这步');
  }

  function startOffline(seat, initFen, autopilotOn) {
    jieqiAbortAI();
    hideJieqiPeek();
    G.gameType = 'chess';
    G.jq = null;
    G.mode = 'offline';
    G.mySeat = seat;
    G.aiSeat = 0;
    G.st = XQ.stateFromFEN(initFen || XQ.START_FEN);   // 识图导入可从任意局面开局
    G.notations = [];
    G.rep = [];   // 重复局面/长将记录（每局重置）
    G.offlineLog = [];
    G.offlineFinalFEN = null;
    G.over = false; G.result = null; G.lastMove = null; G.mateType = null;
    G.clocks = { red: 900000, black: 900000 };
    G.clockWarned = false;
    G.suggestToken++; G.thinkToken++;
    FX.clear();
    board.clearHint();
    ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
    $('ai-level-panel').style.display = 'none';
    $('net-panel').style.display = 'none';
    setChatVisible(false);
    $('offline-panel').style.display = '';
    $('eg-bar').classList.remove('show');
    $('btn-draw').style.display = 'none';
    $('btn-resign').style.display = 'none';
    document.querySelectorAll('#confirm-bar').forEach(e => e.classList.remove('show'));
    if ($('autopilot')) $('autopilot').checked = autopilotOn !== false;   // 识图导入默认关闭替走（只给建议，学习模式）
    G.autopilotPaused = false;
    $('evalbar').style.display = 'block';
    $('room-code-hint').textContent = '线下对战辅助';
    setPlayerCards();
    updatePlayerInfo();
    showScene('game');
    redraw();
    renderNotation();
    refreshClocks();
    afterOfflineMove();
  }

  /* ---------- 截图识图导入：外部对局截图 → 识别盘面 → 载入支招 ---------- */
  const IMP = { img: null, corners: [], rect: null, cells: null, capturing: false };

  function importStatus(msg) { $('import-status').textContent = msg; }

  function openImport() {
    SFX.S.click();
    IMP.img = null; IMP.corners = []; IMP.rect = null; IMP.cells = null; IMP.capturing = false;
    $('import-red-side').value = 'bottom';
    $('import-turn').value = 'red';
    $('import-shot').style.display = 'none';
    $('import-result').style.display = 'none';
    $('import-recalc').style.display = 'none';
    importStatus('等待截图：Ctrl+V 粘贴 / 选择图片 / 截取屏幕');
    $('dialog-import').classList.add('show');
  }

  function closeImport() { $('dialog-import').classList.remove('show'); }

  function importSetImage(img) {
    /* 限最大边 1600，防巨型截图拖慢矫正 */
    const s = Math.min(1, 1600 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.width * s));
    cv.height = Math.max(1, Math.round(img.height * s));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    IMP.img = cv; IMP.corners = []; IMP.rect = null; IMP.cells = null;
    const shot = $('import-shot');
    shot.style.display = '';
    shot.width = cv.width; shot.height = cv.height;
    shot.getContext('2d').drawImage(cv, 0, 0);
    $('import-result').style.display = 'none';
    $('import-recalc').style.display = 'none';
    importStatus('已载入截图（' + cv.width + '×' + cv.height + '）：依次点击棋盘四个角的交叉点——左上 → 右上 → 右下 → 左下');
  }

  function importLoadFile(file) {
    if (!file || !file.type || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); importSetImage(img); };
    img.src = url;
  }

  async function importCaptureScreen() {
    if (IMP.capturing) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      importStatus('当前浏览器不支持直接截屏，请先截图后 Ctrl+V 粘贴，或点「选择图片」'); return;
    }
    IMP.capturing = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const v = document.createElement('video');
      v.srcObject = stream; v.muted = true;
      await v.play();
      await new Promise(r => setTimeout(r, 400));   // 等首帧渲染稳定
      const cv = document.createElement('canvas');
      cv.width = v.videoWidth; cv.height = v.videoHeight;
      cv.getContext('2d').drawImage(v, 0, 0);
      stream.getTracks().forEach(t => t.stop());
      importSetImage(cv);
    } catch (e) {
      importStatus('截屏取消或失败，可改用 Ctrl+V 粘贴截图');
    } finally { IMP.capturing = false; }
  }

  function importShotClick(e) {
    if (!IMP.img || IMP.corners.length >= 4) return;
    const shot = $('import-shot');
    const r = shot.getBoundingClientRect();
    const x = Math.round((e.clientX - r.left) * shot.width / r.width);
    const y = Math.round((e.clientY - r.top) * shot.height / r.height);
    IMP.corners.push([x, y]);
    $('import-loupe').style.display = 'none';
    const c2 = shot.getContext('2d');
    c2.fillStyle = '#ff3b1d'; c2.strokeStyle = '#fff'; c2.lineWidth = 2;
    c2.beginPath(); c2.arc(x, y, 7, 0, Math.PI * 2); c2.fill(); c2.stroke();
    c2.font = 'bold 15px sans-serif';
    c2.fillStyle = '#ff3b1d';
    c2.fillText('' + IMP.corners.length, x + 9, y - 8);
    const names = ['左上', '右上', '右下', '左下'];
    if (IMP.corners.length < 4) {
      importStatus('已点 ' + IMP.corners.length + ' 个角，下一个：' + names[IMP.corners.length] + '角交叉点');
    } else {
      $('import-recalc').style.display = '';
      $('import-loupe').style.display = 'none';
      importStatus('识别中…（自动贴合网格）');
      setTimeout(refineAndDraw, 30);
    }
  }

  /* 放大镜：标定四角时跟随鼠标，4× 显示落点周边，保证点在交叉点上 */
  function importShotMove(e) {
    if (!IMP.img || IMP.corners.length >= 4) return;
    const shot = $('import-shot');
    const loupe = $('import-loupe');
    const r = shot.getBoundingClientRect();
    const x = (e.clientX - r.left) * shot.width / r.width;
    const y = (e.clientY - r.top) * shot.height / r.height;
    const K = 4, R = 18;   // 4× 放大，取 36×36 原图区域
    const lc = loupe.getContext('2d');
    lc.imageSmoothingEnabled = false;
    lc.fillStyle = '#000';
    lc.fillRect(0, 0, 150, 150);
    lc.drawImage(shot, x - R, y - R, R * 2, R * 2, 0, 0, 150, 150);
    lc.strokeStyle = '#00e5ff'; lc.lineWidth = 1.5;
    lc.beginPath();
    lc.moveTo(75, 0); lc.lineTo(75, 62); lc.moveTo(75, 88); lc.lineTo(75, 150);
    lc.moveTo(0, 75); lc.lineTo(62, 75); lc.moveTo(88, 75); lc.lineTo(150, 75);
    lc.stroke();
    lc.strokeStyle = '#ff3b1d';
    lc.beginPath(); lc.arc(75, 75, 10, 0, Math.PI * 2); lc.stroke();
    loupe.style.display = '';
    /* 贴在截图旁边，不挡鼠标 */
    const wrapR = shot.parentElement.getBoundingClientRect();
    let lx = e.clientX - wrapR.left + 24, ly = e.clientY - wrapR.top - 75;
    lx = Math.max(0, Math.min(lx, wrapR.width - 154));
    ly = Math.max(0, Math.min(ly, wrapR.height - 154));
    loupe.style.position = 'absolute';
    loupe.style.left = lx + 'px';
    loupe.style.top = ly + 'px';
  }
  function importShotLeave() { $('import-loupe').style.display = 'none'; }

  function runImport() {
    importStatus('识别中…');
    setTimeout(() => {
      try {
        IMP.rect = IMGIMP.rectify(IMP.img, IMP.corners);
        if (!IMP.rect) { importStatus('四个角标定不合法（要点在 4 个不同的交叉点上）——点「重选四角」再来'); return; }
        IMP.cells = IMGIMP.detect(IMP.rect).cells;
        const pv = $('import-preview');
        pv.style.display = '';
        pv.width = IMGIMP.W; pv.height = IMGIMP.H;
        drawImportPreview();
        $('import-result').style.display = '';
        const pieces = IMP.cells.filter(c => !isNaN(c.p) && c.p !== 0).length;
        const unknown = IMP.cells.filter(c => isNaN(c.p)).length;
        importStatus('识别完成：' + pieces + ' 颗棋子' + (unknown ? '，' + unknown + ' 颗未认出（橙圈 ？，点击格子手改）' : '') + '。确认「红方位置 / 轮到谁走」后点「载入对局」。');
      } catch (err) {
        importStatus('识别出错：' + (err.message || err));
      }
    }, 30);
  }

  /* 粗四角 → 棋子圆盘拟合吸附到真实网格（点歪一点也能对齐） */
  function refineAndDraw() {
    const ref = IMGIMP.refineCorners(IMP.img, IMP.corners);
    if (ref) {
      IMP.corners = ref.corners;
      const c2 = $('import-shot').getContext('2d');
      c2.clearRect(0, 0, $('import-shot').width, $('import-shot').height);
      c2.drawImage(IMP.img, 0, 0);
      c2.fillStyle = '#ff3b1d'; c2.strokeStyle = '#fff'; c2.lineWidth = 2;
      IMP.corners.forEach(([x, y], k) => {
        c2.beginPath(); c2.arc(x, y, 7, 0, Math.PI * 2); c2.fill(); c2.stroke();
        c2.font = 'bold 15px sans-serif';
        c2.fillStyle = '#ff3b1d';
        c2.fillText('' + (k + 1), x + 9, y - 8);
        c2.fillStyle = '#ff3b1d';
      });
    }
    runImport();
  }

  /* 自动找角：Hough 检测网格线族，成功则直接标角并识别 */
  function importAutoCorners() {
    if (!IMP.img) { importStatus('先载入截图（Ctrl+V / 选择图片 / 截取屏幕）'); return; }
    importStatus('自动找角中…');
    setTimeout(() => {
      const res = IMGIMP.autoCorners(IMP.img);
      if (!res) { importStatus('自动找角失败（画面线条太乱？）——请用鼠标手动点四个角，放大镜会帮你点准'); return; }
      IMP.corners = res.corners.slice();
      const shot = $('import-shot');
      shot.getContext('2d').clearRect(0, 0, shot.width, shot.height);
      shot.getContext('2d').drawImage(IMP.img, 0, 0);
      const c2 = shot.getContext('2d');
      c2.fillStyle = '#ff3b1d'; c2.strokeStyle = '#fff'; c2.lineWidth = 2;
      IMP.corners.forEach(([x, y], k) => {
        c2.beginPath(); c2.arc(x, y, 7, 0, Math.PI * 2); c2.fill(); c2.stroke();
        c2.font = 'bold 15px sans-serif';
        c2.fillStyle = '#ff3b1d';
        c2.fillText('' + (k + 1), x + 9, y - 8);
        c2.fillStyle = '#ff3b1d';
      });
      $('import-recalc').style.display = '';
      $('import-loupe').style.display = 'none';
      runImport();
    }, 30);
  }

  function drawImportPreview() {
    const pv = $('import-preview');
    const c2 = pv.getContext('2d');
    c2.clearRect(0, 0, pv.width, pv.height);
    c2.drawImage(IMGIMP.annotate(IMP.rect, IMP.cells), 0, 0);
  }

  function importPreviewClick(e) {
    if (!IMP.cells) return;
    const pv = $('import-preview');
    const r = pv.getBoundingClientRect();
    const x = (e.clientX - r.left) * pv.width / r.width;
    const y = (e.clientY - r.top) * pv.height / r.height;
    const c = Math.round((x - IMGIMP.MARGIN) / IMGIMP.CELL);
    const rr = Math.round((y - IMGIMP.MARGIN) / IMGIMP.CELL);
    if (c < 0 || c > 8 || rr < 0 || rr > 9) return;
    const cell = IMP.cells[rr * 9 + c];
    /* 循环改子：? / 空 → 红1..7 → 黑1..7 → 空 */
    const p0 = (isNaN(cell.p) || !cell.p) ? 0 : cell.p;
    let p;
    if (p0 === 0) p = 1;
    else if (p0 > 0) p = p0 === 7 ? -1 : p0 + 1;
    else p = p0 === -7 ? 0 : p0 + 1;
    cell.p = p;
    cell.disc = p !== 0;
    if (p) cell.side = p > 0 ? 'red' : 'black';
    drawImportPreview();
    const unknown = IMP.cells.filter(cc => isNaN(cc.p)).length;
    importStatus(unknown ? '还有 ' + unknown + ' 颗未认出（橙圈 ？），点击改成具体兵种' : '盘面就绪：确认红方位置与轮次后，点「载入对局并支招」');
  }

  /* 宽高对调：横置盘的网格 9/10 方向与点角顺序相反时，交换 TR/BL 重识别 */
  function importSwap() {
    if (!IMP.corners || IMP.corners.length !== 4) return;
    SFX.S.click();
    IMP.corners = [IMP.corners[0], IMP.corners[3], IMP.corners[2], IMP.corners[1]];
    const shot = $('import-shot');
    shot.getContext('2d').clearRect(0, 0, shot.width, shot.height);
    shot.getContext('2d').drawImage(IMP.img, 0, 0);
    const c2 = shot.getContext('2d');
    c2.fillStyle = '#ff3b1d'; c2.strokeStyle = '#fff'; c2.lineWidth = 2;
    IMP.corners.forEach(([x, y], k) => {
      c2.beginPath(); c2.arc(x, y, 7, 0, Math.PI * 2); c2.fill(); c2.stroke();
      c2.font = 'bold 15px sans-serif';
      c2.fillStyle = '#ff3b1d';
      c2.fillText('' + (k + 1), x + 9, y - 8);
      c2.fillStyle = '#ff3b1d';
    });
    runImport();
  }

  function importApply() {
    if (!IMP.cells) return;
    const unknown = IMP.cells.filter(c => isNaN(c.p)).length;
    if (unknown) { importStatus('还有 ' + unknown + ' 颗未认出的子（橙圈 ？），先点击改成具体兵种再载入'); return; }
    const redPos = $('import-red-side').value;
    const turn = $('import-turn').value === 'red' ? 1 : -1;
    const fen = IMGIMP.toFEN(IMP.cells, redPos, turn);
    const st = XQ.stateFromFEN(fen);
    if (st.kings[0] == null || st.kings[1] == null) { importStatus('盘面上缺帅/将，无法分析——点击对应格子补上'); return; }
    if (XQ.kingsFacing(st) || XQ.inCheck(st, -st.turn)) {
      importStatus('盘面不合法：轮到一方走棋时对方却在被将军（或将帅照面）——检查王的周围格子'); return;
    }
    closeImport();
    startOffline(turn, fen, false);
    setTimeout(() => FX.banner('盘面已导入', { hold: 900 }), 80);
  }

  /* ---------- 复盘分析：逐着对比皮卡鱼 + 风格画像 ---------- */
  let reviewAbort = false;
  let lastReportText = '';
  let reviewSession = null;   // { fens, log, rows, reportHtml, reportText }
  let replayState = null;     // { p } 回放游标：0=初始局面，N=终局
  const REVIEW_CLS = [
    { max: 15,  key: 'good',     label: '好棋' },
    { max: 60,  key: 'ok',       label: '正常' },
    { max: 150, key: 'inacc',    label: '不够精确' },
    { max: 350, key: 'mistake',  label: '失误' },
    { max: 800, key: 'blunder',  label: '大漏招' },
    { max: 1e9, key: 'blunder2', label: '败着' },
  ];
  function clampEval(e) {
    if (!e) return 0;
    let v = e.score || 0;
    if (e.kind === 'mate') v = v > 0 ? 10000 : -10000;
    return Math.max(-2500, Math.min(2500, v));
  }

  async function offlineReview() {
    if (G.mode !== 'offline' || !G.offlineLog.length) return;
    const log = G.offlineLog.slice();
    const fens = log.map(e => e.fenBefore);
    fens.push(G.offlineFinalFEN || XQ.toFEN(G.st));
    const total = fens.length;
    const movetime = +(localStorage.getItem('xq-review-speed') || 350);
    reviewAbort = false;
    $('review-body').innerHTML = '<div id="review-progress" class="review-progress">正在启动分析…</div>';
    $('dialog-review').classList.add('show');
    const setProg = (i) => {
      const p = $('review-progress');
      if (p) p.innerHTML = '皮卡鱼逐着分析中… 第 ' + i + ' / ' + total + ' 个局面' +
        '<div class="bar-wrap"><div class="bar" style="width:' + Math.round(i / total * 100) + '%"></div></div>';
    };
    const evals = [];
    try {
      for (let i = 0; i < total; i++) {
        if (reviewAbort) return;
        setProg(i);
        const resp = await fetch('/api/bestmove', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fen: fens[i], movetime }),
        });
        if (!resp.ok) throw new Error('服务器返回 ' + resp.status);
        evals.push(await resp.json());
      }
    } catch (e) {
      $('review-body').innerHTML = '<div class="review-progress review-error">复盘失败：' + e.message +
        '<br>复盘需要开启服务器（皮卡鱼引擎托管在 node 服务端）。</div>';
      return;
    }
    const report = buildReviewReport(log, evals);
    lastReportText = report.text;
    reviewSession = { fens, log, rows: report.rows, reportHtml: report.html, reportText: report.text };
    $('review-body').innerHTML = report.html;
    drawLossChart(report.rows);
    wireReviewRows();
    /* 已结束的对局自动存档 */
    if (G.over) {
      try {
        const hist = JSON.parse(localStorage.getItem('xq-history') || '[]');
        hist.push({
          ts: Date.now(), seat: G.mySeat,
          result: G.result, mateType: G.mateType || null,
          notation: G.notations.slice(), fens,
          rows: report.rows.map(r => ({ p: r.e.ply, m: r.e.mover, n: r.e.notation, cls: r.cls, label: r.label, loss: r.loss, better: r.better, from: r.e.from, to: r.e.to })),
          sum: report.sum, style, captures: report.captures, checks: report.checks,
          fav: report.fav, avgLoss: report.avgLoss, sloppy: report.sloppy, meCount: report.meCount,
          html: report.html, text: report.text,
        });
        while (hist.length > 40) hist.shift();
        localStorage.setItem('xq-history', JSON.stringify(hist));
      } catch (err) { /* 存储超限忽略 */ }
    }
  }

  function buildReviewReport(log, evals) {
    const meSide = G.mySeat === 1 ? '红' : '黑';
    const rows = [];
    const sum = { good: 0, inacc: 0, mistake: 0, blunder: 0 };
    let meLossSum = 0, meCnt = 0;
    for (let i = 0; i < log.length; i++) {
      const e = log[i];
      const s0 = clampEval(evals[i]);
      const s1 = -clampEval(evals[i + 1]);
      const loss = Math.max(0, s0 - s1);
      const nxt = evals[i + 1];
      let cls, label;
      if (nxt && nxt.kind === 'mate') {
        if (nxt.score > 0) { cls = 'mate'; label = '绝杀！'; }
        else { cls = 'blunder2'; label = '被将死'; }
      } else {
        const bucket = REVIEW_CLS.find(b => loss <= b.max);
        cls = bucket.key; label = bucket.label;
      }
      if (e.mover === 'me') {
        meLossSum += loss; meCnt++;
        if (cls === 'mate' || cls === 'good') sum.good++;
        else if (cls === 'inacc') sum.inacc++;
        else if (cls === 'mistake') sum.mistake++;
        else if (cls === 'blunder' || cls === 'blunder2') sum.blunder++;
      }
      rows.push({ i, e, loss, cls, label, isMe: e.mover === 'me',
        better: (loss > 150 && evals[i] && evals[i].legal && evals[i].notation) ? evals[i].notation : '' });
    }
    /* 风格画像（基于我方全部着法的启发式统计） */
    const meMoves = log.filter(e => e.mover === 'me');
    const captures = meMoves.filter(e => e.cap).length;
    const checks = meMoves.filter(e => e.checked).length;
    let fwd = 0;
    for (const e of meMoves) {
      const dr = (e.from / 9 | 0) - (e.to / 9 | 0);
      if (G.mySeat === 1 ? dr > 0 : dr < 0) fwd++;
    }
    const n = Math.max(1, meMoves.length);
    const aggr = (captures * 2 + checks * 3 + fwd) / n;
    let style = '均衡全面型';
    if (aggr >= 1.6) style = '激进进攻型';
    else if (aggr <= 0.7) style = '稳健防守型';
    const usage = {};
    for (const e of meMoves) usage[e.piece] = (usage[e.piece] || 0) + 1;
    const fav = Object.entries(usage).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([p, c]) => p + '×' + c).join('　');
    const avgLoss = meCnt ? Math.round(meLossSum / meCnt) : 0;
    const sloppy = meCnt ? Math.round((sum.inacc + sum.mistake + sum.blunder) / meCnt * 100) : 0;
    /* HTML */
    let html = '<div class="review-summary">' +
      '<div class="review-chip"><b>' + sum.good + '</b><small>好棋</small></div>' +
      '<div class="review-chip"><b>' + sum.inacc + '</b><small>不够精确</small></div>' +
      '<div class="review-chip"><b>' + sum.mistake + '</b><small>失误</small></div>' +
      '<div class="review-chip"><b>' + sum.blunder + '</b><small>漏招/败着</small></div>' +
      '<div class="review-chip"><b>' + avgLoss + '</b><small>平均每步损失</small></div>' +
      '<div class="review-chip"><b>' + sloppy + '%</b><small>走偏率</small></div>' +
      '</div>' +
      '<canvas id="loss-chart"></canvas>' +
      '<div class="chart-hint">折线=每步损失走势（红点=你方着法，灰点=对手；黄/橙/红虚线=失误/大漏招/败着阈值）。点击下方任意一行，可在棋盘上回放该局面。</div>' +
      '<div class="review-style">风格画像（' + meSide + '方 · ' + meMoves.length + ' 步，含皮卡鱼代走）：<b>' + style + '</b><br>' +
      '吃子 ' + captures + ' 次 · 将军 ' + checks + ' 次 · 前进着法 ' + Math.round(fwd / n * 100) + '% · 偏好棋子：' + (fav || '—') +
      '</div>' +
      '<div class="review-list">';
    for (const r of rows) {
      const badge = '<span class="rb rb-' + (r.isMe ? r.cls : 'opp') + '">' + (r.isMe ? r.label : '对手 ' + r.label) + '</span>';
      html += '<div class="review-row clickable" data-idx="' + r.i + '">' +
        '<span class="no">#' + r.e.ply + '</span>' +
        '<span class="mv ' + (r.isMe ? 'me' : 'opp') + '">' + r.e.notation + '</span>' + badge +
        (r.better ? '<span class="best">更好的走法：' + r.better + '</span>' : '') +
        '<span class="loss">损失 ' + r.loss + '</span>' +
        '</div>';
    }
    html += '</div>';
    /* 纯文本战报 */
    let text = '【象棋复盘战报】' + meSide + '方视角 · 共 ' + log.length + ' 着\n' +
      '好棋 ' + sum.good + ' | 不够精确 ' + sum.inacc + ' | 失误 ' + sum.mistake + ' | 漏招/败着 ' + sum.blunder +
      ' | 平均每步损失 ' + avgLoss + ' | 走偏率 ' + sloppy + '%\n' +
      '风格：' + style + '（吃子' + captures + ' 将军' + checks + ' 前进' + Math.round(fwd / n * 100) + '% 偏好：' + (fav || '—') + '）\n';
    for (const r of rows) {
      if (r.isMe && (r.cls !== 'good' && r.cls !== 'ok' && r.cls !== 'mate'))
        text += '#' + r.e.ply + ' ' + r.e.notation + ' [' + r.label + ' 损失' + r.loss + ']' +
          (r.better ? ' 更好走法：' + r.better : '') + '\n';
    }
    return { html, text, rows, sum, style, captures, checks, fav, avgLoss, sloppy, meCount: meMoves.length };
  }

  /* ---------- 损失曲线 ---------- */
  function drawLossChart(rows) {
    const cv = document.getElementById('loss-chart');
    if (!cv || !rows.length) return;
    const W = 660, H = 130, PADT = 14, PADB = 8;
    cv.width = W * 2; cv.height = H * 2;
    const ctx = cv.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const maxLoss = Math.max(250, ...rows.map(r => Math.min(r.loss, 800))) * 1.1;
    const x = i => 10 + (W - 20) * (rows.length === 1 ? 0.5 : i / (rows.length - 1));
    const y = v => PADT + (H - PADT - PADB) * (1 - Math.min(v, maxLoss) / maxLoss);
    ctx.strokeStyle = '#d8c391'; ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    ctx.setLineDash([4, 4]);
    for (const [v, color, label] of [[150, '#c9a227', '失误'], [350, '#e07b28', '大漏招'], [800, '#d0342c', '败着']]) {
      if (v > maxLoss) continue;
      ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(6, y(v)); ctx.lineTo(W - 6, y(v)); ctx.stroke();
      ctx.fillStyle = color; ctx.font = '10px sans-serif'; ctx.fillText(label, W - 58, y(v) - 3);
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(138,100,50,.45)'; ctx.beginPath();
    rows.forEach((r, i) => { const px = x(i), py = y(r.loss); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke();
    for (const [i, r] of rows.entries()) {
      ctx.beginPath(); ctx.arc(x(i), y(r.loss), 4, 0, Math.PI * 2);
      ctx.fillStyle = r.isMe ? (r.loss > 350 ? '#d0342c' : r.loss > 150 ? '#e07b28' : '#2e8b57') : '#9a8a68';
      ctx.fill();
    }
  }

  /* ---------- 回放模式 ---------- */
  function wireReviewRows() {
    document.querySelectorAll('#review-body .review-row.clickable').forEach(row => {
      row.onclick = () => enterReplay((+row.dataset.idx) + 1);
    });
  }
  function enterReplay(p) {
    if (!reviewSession) return;
    replayState = { p: Math.max(0, Math.min(reviewSession.fens.length - 1, p)) };
    $('dialog-review').classList.remove('show');
    drawReplayPosition();
    $('replay-bar').style.display = 'flex';
  }
  function drawReplayPosition() {
    if (!replayState || !reviewSession) return;
    const p = replayState.p;
    const st = XQ.stateFromFEN(reviewSession.fens[p]);
    const last = p > 0 ? { from: reviewSession.log[p - 1].from, to: reviewSession.log[p - 1].to } : null;
    board.setState(st, { lastMove: last });
    const row = p > 0 ? reviewSession.rows[p - 1] : null;
    const rowText = row ? (row.e ? row.e.notation : row.n) : '';
    $('rp-label').textContent = '第 ' + p + ' / ' + (reviewSession.fens.length - 1) + ' 步' +
      (row ? '：' + rowText + '（' + row.label + '）' : '（初始局面）');
    document.querySelectorAll('#review-body .review-row').forEach(r => {
      r.classList.toggle('sel', (+r.dataset.idx) === p - 1);
    });
  }
  function exitReplay() {
    replayState = null;
    $('replay-bar').style.display = 'none';
    redraw();   // 恢复实时局面
    if (G.mode === 'offline' && !G.over && G.st.turn === G.mySeat &&
        $('autopilot').checked && !G.autopilotPaused) offlineSuggest();
  }

  /* ---------- 历史存档 ---------- */
  function openStoredReview(entry) {
    reviewSession = {
      fens: entry.fens,
      log: entry.rows.map(r => ({ ply: r.p, mover: r.m, notation: r.n, from: r.from, to: r.to })),
      rows: entry.rows.map(r => ({ loss: r.loss, cls: r.cls, label: r.label, isMe: r.m === 'me', better: r.better,
        e: { ply: r.p, mover: r.m, notation: r.n, from: r.from, to: r.to } })),
      reportHtml: entry.html, reportText: entry.text,
    };
    lastReportText = entry.text;
    $('review-body').innerHTML = entry.html;
    drawLossChart(reviewSession.rows);
    wireReviewRows();
    $('dialog-history').classList.remove('show');
    $('dialog-review').classList.add('show');
  }

  function drawGrowthChart(hist) {
    const cv = document.getElementById('history-growth');
    if (!cv || hist.length < 1) return;
    const W = 640, H = 150, PADT = 18, PADB = 20;
    cv.width = W * 2; cv.height = H * 2;
    const ctx = cv.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = '#d8c391'; ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    const n = hist.length;
    const x = i => 30 + (W - 50) * (n === 1 ? 0.5 : i / (n - 1));
    const y = v => PADT + (H - PADT - PADB) * (1 - v / 100);
    ctx.setLineDash([4, 4]); ctx.strokeStyle = '#c9a227';
    ctx.beginPath(); ctx.moveTo(20, y(30)); ctx.lineTo(W - 20, y(30)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#c9a227'; ctx.font = '10px sans-serif';
    ctx.fillText('走偏率 30% 参考线', W - 110, y(30) - 4);
    ctx.strokeStyle = '#b03024'; ctx.beginPath();
    hist.forEach((h, i) => { const px = x(i), py = y(h.sloppy || 0); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke();
    hist.forEach((h, i) => {
      ctx.beginPath(); ctx.arc(x(i), y(h.sloppy || 0), 4, 0, Math.PI * 2);
      ctx.fillStyle = '#b03024'; ctx.fill();
      ctx.fillStyle = '#5e3a12'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText((h.sloppy || 0) + '%', x(i), y(h.sloppy || 0) - 8);
      if (n <= 20 || i % Math.ceil(n / 20) === 0) ctx.fillText('#' + (i + 1), x(i), H - 6);
    });
    ctx.textAlign = 'left';
  }

  function openHistory() {
    let hist = [];
    try { hist = JSON.parse(localStorage.getItem('xq-history') || '[]'); } catch (e) {}
    const body = $('history-body');
    if (!hist.length) {
      body.innerHTML = '<div class="history-empty">还没有已完成的对局复盘<br>线下模式下一整局结束后点「复盘分析」即自动存档</div>';
    } else {
      const list = hist.map((h, i) => {
        const win = h.result && (h.result.winner === h.seat);
        const draw = h.result && h.result.winner === 0;
        const d = new Date(h.ts);
        const ds = (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        return '<div class="hist-item" data-i="' + i + '">' +
          '<span class="hdate">' + ds + '</span>' +
          '<span class="hres ' + (draw ? '' : win ? 'win' : 'lose') + '">' + (draw ? '和棋' : win ? '胜' : '负') + '</span>' +
          '<span class="hstats">好棋 ' + (h.sum ? h.sum.good : '—') + ' · 漏招 ' + (h.sum ? h.sum.mistake + h.sum.blunder : '—') +
          ' · 走偏 ' + (h.sloppy || 0) + '% · ' + h.style + '</span>' +
          '</div>';
      }).join('');
      body.innerHTML = '<canvas id="history-growth"></canvas>' + list;
      drawGrowthChart(hist);
      body.querySelectorAll('.hist-item').forEach(item => {
        item.onclick = () => openStoredReview(hist[+item.dataset.i]);
      });
    }
    $('dialog-history').classList.add('show');
  }

  /* ---------- 局势评估条 ---------- */
  function setEvalBar(score, kind, moverSeat) {
    const bar = $('evalbar');
    if (!bar || bar.style.display === 'none') return;
    let frac;
    if (kind === 'mate') frac = score > 0 ? 1 : 0;
    else frac = 1 / (1 + Math.exp(-(score || 0) / 400));
    if (moverSeat === -1) frac = 1 - frac;   // 评分是行棋方视角 → 换算成红方占比
    frac = Math.max(0.04, Math.min(0.96, frac));
    $('evalbar-red').style.height = Math.round(frac * 608) + 'px';
    const pct = Math.round(frac * 100);
    const t1 = $('evalbar-tag'), t2 = $('evalbar-tag2');
    t1.style.display = 'block'; t2.style.display = 'block';
    t1.textContent = '黑 ' + (100 - pct) + '%';   // 条上方 = 黑方（上暗下红）
    t2.textContent = '红 ' + pct + '%';           // 条下方 = 红方
  }
  /* 引擎分（行棋方视角）→ 行棋方胜率百分比文本 */
  function winRateText(score) {
    const share = Math.abs(score || 0) > 9000 ? 0.99 : 1 / (1 + Math.exp(-(score || 0) / 400));
    return Math.round(share * 100);
  }
  function hideEvalBar() {
    const bar = $('evalbar');
    if (bar) bar.style.display = 'none';
    ['evalbar-tag', 'evalbar-tag2'].forEach(id => {
      const t = $(id);
      if (t) t.style.display = 'none';
    });
  }

  /* ---------- 自动替走暂停（悔棋/退回后） ---------- */
  function showPausedUI(msg) {
    const el = $('offline-status');
    el.className = 'offline-status wait';
    el.textContent = msg || '已悔棋，皮卡鱼自动替走已暂停';
    const sg = $('offline-suggest');
    sg.innerHTML = '';
    const btn = document.createElement('button');
    btn.textContent = msg ? '🤖 还是让皮卡鱼走' : '🤖 重算并替走';
    btn.style.cssText = 'width:100%;padding:9px;border-radius:8px;border:1px solid #e8c96a;cursor:pointer;font-size:14px;background:linear-gradient(180deg,#b8860b,#8a6508);color:#fff';
    btn.onclick = () => { SFX.S.click(); G.autopilotPaused = false; offlineSuggest(); };
    sg.appendChild(btn);
  }

  /* ---------- 沙盘推演：独立棋盘，自动演示杀招 / 亲手试杀 / 逐步回放 ---------- */
  let sbBoard = null;
  let sb = null;               // { st, baseFen, pv, pvIdx, demo, hist, pos, lastMove }
  let sbDemoTimer = null;
  let lastSandboxSeed = null;  // { fen, pv, mateIn } 最近一次检测到绝杀的局面

  function sbEnsureBoard() {
    if (!sbBoard) sbBoard = new Board($('sandbox-board'));
    return sbBoard;
  }
  function openSandbox(fen, pv, mateIn) {
    sbEnsureBoard();
    sbBoard.onUserMove = (from, to) => {
      if (!sb || sb.demo) return;
      const res = sbMakeMove(from, to, true);
      if (res === 'over') return;
      sbEngineReply();   // 用户落子后皮卡鱼防守
    };
    sbBoard.canInteract = () => !!sb && !sb.demo;
    sb = { st: XQ.stateFromFEN(fen), baseFen: fen, pv: pv || [], pvIdx: 0, demo: false, hist: [], pos: 0, lastMove: null };
    if (sbDemoTimer) { clearTimeout(sbDemoTimer); sbDemoTimer = null; }
    $('sandbox-mate').textContent = mateIn ? `发现 ${mateIn} 步绝杀！` : '';
    $('sb-demo').style.display = ''; $('sb-stop').style.display = 'none';
    $('dialog-sandbox').classList.add('show');
    sbRender(pv && pv.length
      ? '沙盘就绪：▶ 自动演示绝杀路线，◀ ▶ 随时逐步回放细看；也可亲手试杀。'
      : '沙盘就绪：可亲手落子，皮卡鱼会逐着防守；或点「▶ 自动演示」互弈。◀ ▶ 随时回放。');
  }
  function sbStopDemo() {
    if (!sb) return;   // 沙盘未打开过时 sb 为 null；返回大厅等入口会先调这里，必须能安全空转
    sb.demo = false;
    if (sbDemoTimer) { clearTimeout(sbDemoTimer); sbDemoTimer = null; }
    $('sb-demo').style.display = ''; $('sb-stop').style.display = 'none';
  }
  function sbUpdateTrail() {
    const t = $('sandbox-trail');
    if (!sb.hist.length) { t.innerHTML = '（尚无着法）'; return; }
    let html = '';
    for (let i = 0; i < sb.hist.length; i += 2) {
      const cur = i === sb.pos - 1 || i + 1 === sb.pos - 1;   // 当前浏览到的半回合所在行
      const cls = i >= sb.pos ? ' future' : (cur ? ' cur' : '');
      html += (i ? '<br>' : '') + '<span class="sb-row' + cls + '" data-i="' + i + '"><b>' + (i / 2 + 1) + '.</b> ' +
        sb.hist[i].notation + (sb.hist[i + 1] ? '　' + sb.hist[i + 1].notation : '') + '</span>';
    }
    t.innerHTML = html;
    const mark = t.querySelector('.sb-row.cur') || t.querySelector('.sb-row.future');
    if (mark) mark.scrollIntoView({ block: 'nearest' });
  }
  function sbRender(msg) {
    sbBoard.setState(sb.st, { lastMove: sb.lastMove });
    if (msg !== undefined) $('sandbox-status').textContent = msg;
    sbUpdateTrail();
  }
  /* 在沙盘上走一步（带动画与音效）。返回 'over' | true | false。
   * pos < hist.length 时走新着 = 从该局面分叉，后面被回退的着法作废 */
  function sbMakeMove(from, to, animate) {
    const m = XQ.encode(from, to);
    if (!XQ.legalMoves(sb.st).includes(m)) return false;
    const notation = XQ.moveToChinese(sb.st, m);
    const cap = sb.st.board[to];
    XQ.make(sb.st, m);
    sb.hist.length = sb.pos;
    sb.hist.push({ from, to, notation, cap });
    sb.pos++;
    sb.lastMove = { from, to };
    sbBoard.setState(sb.st, { lastMove: sb.lastMove, animate: !!animate, captured: cap });
    sbUpdateTrail();
    SFX.S.drop();
    if (cap) setTimeout(() => SFX.S.capture(), 140);
    const st1 = XQ.status(sb.st);
    if (st1.over) {
      sbStopDemo();
      const winTxt = st1.winner === 0 ? '和棋' : (st1.winner === (G.mySeat || 1) ? '绝杀达成！🎉' : '被将死');
      $('sandbox-status').textContent = '沙盘终局：' + (st1.reason === 'checkmate' ? winTxt + '（' + (XQ.detectMateType(sb.st) || '') + '）' : (st1.reason === 'stalemate' ? '困毙' : st1.reason));
      SFX.S.mate();
      return 'over';
    }
    return true;
  }
  function sbPaint() {
    sbBoard.setState(sb.st, { lastMove: sb.lastMove });
    sbUpdateTrail();
  }
  /* 回放：退一步（非破坏式，可 ▶ 下一步 重放） */
  function sbStepBack() {
    if (!sb || sb.pos <= 0) { $('sandbox-status').textContent = '已经在起始局面'; return; }
    sbStopDemo();
    XQ.unmake(sb.st);
    sb.pos--;
    const prev = sb.hist[sb.pos - 1];
    sb.lastMove = prev ? { from: prev.from, to: prev.to } : null;
    sbPaint();
    $('sandbox-status').textContent = sb.pos === 0
      ? '已回退到起始局面（▶ 下一步可重放）'
      : '回放 ' + sb.pos + ' / ' + sb.hist.length + ' —— ◀ 继续回退，▶ 前进';
  }
  /* 回放：前进一步（重放历史着法） */
  function sbStepFwd() {
    if (!sb) return;
    if (sb.pos >= sb.hist.length) { $('sandbox-status').textContent = '已是最新局面（可继续落子或点 ▶ 自动演示）'; return; }
    sbStopDemo();
    const mv = sb.hist[sb.pos];
    XQ.make(sb.st, XQ.encode(mv.from, mv.to));
    sb.pos++;
    sb.lastMove = { from: mv.from, to: mv.to };
    sbPaint();
    SFX.S.drop();
    if (mv.cap) setTimeout(() => SFX.S.capture(), 140);
    const st1 = XQ.status(sb.st);
    $('sandbox-status').textContent = st1.over
      ? '回放结束：' + (st1.reason === 'checkmate' ? '绝杀（' + (XQ.detectMateType(sb.st) || '') + '）' : (st1.reason === 'stalemate' ? '困毙' : st1.reason))
      : (sb.pos >= sb.hist.length ? '回放到最新局面' : '回放 ' + sb.pos + ' / ' + sb.hist.length);
  }
  /* 回放：跳到第 target 步之后的局面（点击棋谱行） */
  function sbJumpTo(target) {
    if (!sb) return;
    sbStopDemo();
    target = Math.max(0, Math.min(sb.hist.length, target));
    if (target === sb.pos) return;
    while (sb.pos > target) { XQ.unmake(sb.st); sb.pos--; }
    while (sb.pos < target) {
      const mv = sb.hist[sb.pos];
      XQ.make(sb.st, XQ.encode(mv.from, mv.to));
      sb.pos++;
    }
    const prev = sb.hist[sb.pos - 1];
    sb.lastMove = prev ? { from: prev.from, to: prev.to } : null;
    sbPaint();
    SFX.S.drop();
    $('sandbox-status').textContent = sb.pos >= sb.hist.length ? '回放到最新局面' : '回放 ' + sb.pos + ' / ' + sb.hist.length;
  }
  function sbDemoStep() {
    if (!sb || !sb.demo) return;
    if (sb.pvIdx < sb.pv.length) {   // 跟随绝杀路线
      const mv = sb.pv[sb.pvIdx];
      if (XQ.legalMoves(sb.st).includes(XQ.encode(mv.from, mv.to))) {
        sb.pvIdx++;
        const res = sbMakeMove(mv.from, mv.to, true);
        if (res === 'over') return;
        $('sandbox-status').textContent = '自动演示中… 第 ' + Math.ceil(sb.pos / 2) + ' 回合（点 ◀ 可随时回退细看）';
        sbDemoTimer = setTimeout(sbDemoStep, 850);
        return;
      }
      sb.pvIdx = sb.pv.length;   // 局面已偏离绝杀路线 → 转入引擎互弈
    }
    /* 路线播完：引擎对弈演示（双方都用皮卡鱼最佳应手） */
    const fen = XQ.toFEN(sb.st);
    fetch('/api/bestmove', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fen, movetime: 400 }),
    }).then(r => r.json()).then(j => {
      if (!sb || !sb.demo) return;
      if (!j.legal || j.from == null) { sbStopDemo(); sbRender('演示结束'); return; }
      const res = sbMakeMove(j.from, j.to, true);
      if (res === 'over') return;
      sbDemoTimer = setTimeout(sbDemoStep, 650);
    }).catch(() => { sbStopDemo(); sbRender('引擎请求失败，演示停止'); });
  }
  function sbStartDemo() {
    if (!sb) return;
    sb.demo = true;
    /* 已走的着法若恰好是绝杀路线前缀，则从当前进度续播；否则从头演示 */
    let i = 0;
    while (i < sb.pos && i < sb.pv.length && sb.hist[i].from === sb.pv[i].from && sb.hist[i].to === sb.pv[i].to) i++;
    sb.pvIdx = (i === sb.pos) ? sb.pos : 0;
    $('sb-demo').style.display = 'none'; $('sb-stop').style.display = '';
    $('sandbox-status').textContent = sb.pv.length ? '自动演示：皮卡鱼的绝杀路线…' : '自动演示：皮卡鱼双方互弈…';
    sbDemoStep();
  }
  async function sbEngineReply() {
    if (!sb || sb.demo) return;
    const fen = XQ.toFEN(sb.st);
    $('sandbox-status').textContent = '🤖 皮卡鱼防守中…';
    try {
      const resp = await fetch('/api/bestmove', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fen, movetime: 600 }),
      });
      const j = await resp.json();
      if (!sb || sb.demo) return;
      if (j.legal && j.from != null) {
        setEvalBar(j.score, j.kind, G.mySeat);
        const res = sbMakeMove(j.from, j.to, true);
        if (res === 'over') return;
        if (j.kind === 'mate' && j.score > 0) $('sandbox-status').textContent = '⚠ 皮卡鱼宣告：' + j.score + ' 步内将死——沙盘里试试破解！';
        else sbRender('轮到你，继续进攻');
      } else {
        sbStopDemo();
        $('sandbox-status').textContent = '沙盘终局：无合法着法';
      }
    } catch (e) {
      $('sandbox-status').textContent = '引擎请求失败（沙盘对弈需要服务器开启）';
    }
  }
  function bindSandboxUI() {
    $('sb-demo').onclick = () => { SFX.S.click(); sbStartDemo(); };
    $('sb-stop').onclick = () => { SFX.S.click(); sbStopDemo(); sbRender('演示已停止，可继续手动落子'); };
    $('sb-back').onclick = () => { SFX.S.click(); sbStepBack(); };
    $('sb-fwd').onclick = () => { SFX.S.click(); sbStepFwd(); };
    $('sb-reset').onclick = () => {
      SFX.S.click();
      sbStopDemo();
      sb.st = XQ.stateFromFEN(sb.baseFen);
      sb.hist = []; sb.pos = 0; sb.pvIdx = 0; sb.lastMove = null;
      sbRender('已重置到起始局面');
    };
    $('sb-close').onclick = () => { SFX.S.click(); sbStopDemo(); $('dialog-sandbox').classList.remove('show'); };
    $('sandbox-trail').onclick = (e) => {
      const row = e.target.closest('.sb-row');
      if (!row || !sb) return;
      const i = +row.dataset.i;
      if (i >= sb.hist.length) return;
      SFX.S.click();
      sbJumpTo(Math.min(sb.hist.length, i + (sb.hist[i + 1] ? 2 : 1)));
    };
  }

  function bindOfflineUI() {
    $('card-offline').onclick = () => { SFX.S.click(); $('dialog-offline').classList.add('show'); };
    $('card-import').onclick = openImport;
    $('import-close').onclick = closeImport;
    $('import-file-btn').onclick = () => { SFX.S.click(); $('import-file').click(); };
    $('import-file').onchange = (e) => { if (e.target.files[0]) importLoadFile(e.target.files[0]); e.target.value = ''; };
    $('import-capture-btn').onclick = () => { SFX.S.click(); importCaptureScreen(); };
    $('import-auto-btn').onclick = () => { SFX.S.click(); importAutoCorners(); };
    $('import-recalc').onclick = () => {
      SFX.S.click();
      IMP.corners = [];
      $('import-recalc').style.display = 'none';
      $('import-result').style.display = 'none';
      const shot = $('import-shot');
      shot.getContext('2d').clearRect(0, 0, shot.width, shot.height);
      shot.getContext('2d').drawImage(IMP.img, 0, 0);
      importStatus('重新点击四个角：左上 → 右上 → 右下 → 左下');
    };
    $('import-shot').addEventListener('click', importShotClick);
    $('import-shot').addEventListener('mousemove', importShotMove);
    $('import-shot').addEventListener('mouseleave', importShotLeave);
    $('import-preview').addEventListener('click', importPreviewClick);
    $('import-swap').onclick = importSwap;
    $('import-apply').onclick = () => { SFX.S.click(); importApply(); };
    document.addEventListener('paste', (e) => {
      if (!$('dialog-import').classList.contains('show')) return;
      const items = (e.clipboardData || {}).items || [];
      for (const it of items) {
        if (it.type && it.type.startsWith('image/')) {
          importLoadFile(it.getAsFile());
          e.preventDefault();
          return;
        }
      }
    });
    $('offline-cancel').onclick = () => { SFX.S.click(); $('dialog-offline').classList.remove('show'); };
    $('offline-start').onclick = () => {
      SFX.S.click();
      $('dialog-offline').classList.remove('show');
      startOffline($('offline-side').value === 'black' ? -1 : 1);
    };
    $('autopilot').onchange = () => {
      if ($('autopilot').checked) G.autopilotPaused = false;
      if (G.mode === 'offline' && !G.over && $('autopilot').checked && G.st.turn === G.mySeat) {
        offlineSuggest();   // 勾选自动替走时，若正轮到自己则立刻计算并走子
      }
    };
    $('btn-review-now').onclick = () => { SFX.S.click(); offlineReview(); };
    $('btn-history').onclick = () => { SFX.S.click(); openHistory(); };
    $('btn-history-jq').onclick = () => { SFX.S.click(); openHistory(); };
    $('history-close').onclick = () => { SFX.S.click(); $('dialog-history').classList.remove('show'); };
    $('history-clear').onclick = () => {
      if (!confirm('清空全部历史对局存档？')) return;
      localStorage.removeItem('xq-history');
      openHistory();
    };
    const speedSel = $('review-speed');
    speedSel.value = localStorage.getItem('xq-review-speed') || '350';
    speedSel.onchange = () => localStorage.setItem('xq-review-speed', speedSel.value);
    $('review-close').onclick = () => { SFX.S.click(); reviewAbort = true; $('dialog-review').classList.remove('show'); };
    $('review-copy').onclick = async () => {
      if (!lastReportText) return;
      try { await navigator.clipboard.writeText(lastReportText); }
      catch (e) {
        const ta = document.createElement('textarea');
        ta.value = lastReportText;
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      $('review-copy').textContent = '✓ 已复制';
      setTimeout(() => { $('review-copy').textContent = '📋 复制战报'; }, 1500);
    };
    /* 回放条按钮 */
    $('rp-prev').onclick = () => { if (replayState) { replayState.p = Math.max(0, replayState.p - 1); drawReplayPosition(); } };
    $('rp-next').onclick = () => { if (replayState) { replayState.p = Math.min(reviewSession.fens.length - 1, replayState.p + 1); drawReplayPosition(); } };
    $('rp-exit').onclick = () => { SFX.S.click(); exitReplay(); };
    $('rp-report').onclick = () => {
      if (!reviewSession) return;
      $('review-body').innerHTML = reviewSession.reportHtml;
      drawLossChart(reviewSession.rows);
      wireReviewRows();
      $('dialog-review').classList.add('show');
    };
  }

  /* 联机揭棋「送子中」标记：不做本地乐观更新（客户端无 layout，翻开会错显占位角色），
   * 等服务端 move 广播回来再整盘重建；期间锁住棋盘防重复送子 */
  let jqPvpMovePending = false;

  board.onUserMove = (from, to) => {
    if (G.over) return;
    if (G.mode === 'offline') {
      if (applyMove(from, to)) {
        board.clearSelection();
        board.clearHint();
        afterOfflineMove();
      }
      return;
    }
    if (G.mode === 'pve' || G.mode === 'endgame') {
      if (G.st.turn !== G.mySeat) return;
      if (applyMove(from, to)) {
        board.clearSelection();
        if (G.gameType === 'jieqi') setTimeout(() => maybeJieqiAI(), 300);
        else maybeAI();
      }
    } else if (G.mode === 'pvp') {
      if (G.st.turn !== G.mySeat) return;
      if (G.gameType === 'jieqi') {
        if (jqPvpMovePending) return;
        const m = XQ.encode(from, to);
        if (!XQJ.legalMovesJ(G.st).includes(m)) return;
        board.clearSelection();
        board.clearHint();
        jqPvpMovePending = true;
        setTimeout(() => { jqPvpMovePending = false; }, 5000);   // 服务端无响应时兜底解锁
        G.net.move(from, to);
        return;
      }
      // 服务器是权威，本地先走乐观更新，若服务器拒绝会回滚
      const backup = {
        fen: XQ.toFEN(G.st), notations: G.notations.slice(), lastMove: G.lastMove,
      };
      if (applyMove(from, to)) {
        board.clearSelection();
        G.pendingBackup = backup;
        G.net.move(from, to);
      }
    }
  };

  board.canInteract = () => {
    if (G.over) return false;
    if (replayState) return false;   // 回放浏览中：棋盘只读
    if (G.mode === 'offline') return !board.locked;   // 双方着法都由用户录入
    if (G.mode === 'pve' || G.mode === 'endgame') return G.st.turn === G.mySeat && !board.locked;
    if (G.mode === 'pvp') return G.st.turn === G.mySeat && G.net && G.net.connected && !jqPvpMovePending;
    return false;
  };

  /* ---------- 人机 UI ---------- */
  function bindPveUI() {
    $('card-pve').onclick = () => { SFX.S.click(); $('dialog-pve').classList.add('show'); };
    $('pve-cancel').onclick = () => $('dialog-pve').classList.remove('show');
    $('pve-start').onclick = () => {
      SFX.S.click();
      $('dialog-pve').classList.remove('show');
      const sideSel = $('pve-side').value;
      G.mySeat = sideSel === 'red' ? 1 : sideSel === 'black' ? -1 : (Math.random() < .5 ? 1 : -1);
      G.aiSeat = -G.mySeat;
      G.aiLevel = +$('pve-level').value;
      G.mode = 'pve';
      G.gameType = 'chess';
      G.jq = null;
      G.pendingGameType = null;
      jieqiAbortAI();
      hideEvalBar();
      $('ai-level-panel').style.display = '';
      $('offline-panel').style.display = 'none';
      $('net-panel').style.display = 'none';
      setChatVisible(false);
      $('confirm-bar').style.display = 'none !important';
      document.querySelectorAll('#confirm-bar').forEach(e => e.classList.remove('show'));
      $('btn-draw').style.display = 'none';
      $('btn-resign').style.display = '';
      $('opp-name').textContent = '';
      setPlayerCards();
      updatePlayerInfo();
      showScene('game');
      resetGame();
    };
    // 对局中切难度（scope 到 #ai-level-panel：.ai-levels 类名被桌球 #pool-level-panel 复用，全局选择器会误捕桌球档位按钮）
    document.querySelectorAll('#ai-level-panel .ai-levels button[data-lv]').forEach(btn => {
      btn.onclick = () => {
        G.aiLevel = +btn.dataset.lv;
        document.querySelectorAll('#ai-level-panel .ai-levels button[data-lv]').forEach(b => b.classList.toggle('sel', b === btn));
        $('ai-desc').textContent = LEVEL_DESC[G.aiLevel];
        updatePlayerInfo();
        SFX.S.click();
      };
    });
    $('btn-flip').onclick = () => {
      G.mySeat = -G.mySeat; G.aiSeat = -G.aiSeat;
      setPlayerCards(); updatePlayerInfo(); redraw();
      SFX.S.click();
    };
  }
  const LEVEL_DESC = {
    1: '入门：随手走子，适合完全新手。',
    2: '初级：会主动吃子送子，偶尔失误。',
    3: '中级：有战术意识，注意子力安全。',
    4: '高级：稳健老练，抓得住你的漏着。',
    5: '大师：全力搜索，请谨慎挑战。',
  };

  /* ---------- 揭棋入口 ---------- */
  function bindJieqiUI() {
    $('card-jieqi').onclick = () => { SFX.S.click(); $('dialog-jieqi').classList.add('show'); };
    $('jieqi-cancel').onclick = () => { SFX.S.click(); $('dialog-jieqi').classList.remove('show'); };
    $('jieqi-pve-start').onclick = () => {
      SFX.S.click();
      $('dialog-jieqi').classList.remove('show');
      const sel = $('jieqi-side').value;
      const seat = sel === 'red' ? 1 : sel === 'black' ? -1 : (Math.random() < .5 ? 1 : -1);
      startJieqiPve(seat, +$('jieqi-level').value || 2);
    };
    $('jieqi-pvp-start').onclick = () => {
      SFX.S.click();
      if (!G.loggedIn) {
        // 弹窗遮罩在 FX 层之上：用 z-index 更高的 toast 提示，用户看得见
        showHintToast('请先在大厅登录（输个昵称即可）· 人机揭棋免登录', 3200);
        return;
      }
      $('dialog-jieqi').classList.remove('show');
      if (openPvpDialog) openPvpDialog('jieqi');
    };
  }

  /* ---------- 联机 ---------- */
  /* ---------- 残局闯关 ---------- */
  function bindEndgameUI() {
    $('card-endgame').onclick = () => { SFX.S.click(); renderEndgameList(); $('dialog-endgame').classList.add('show'); };
    $('eg-cancel').onclick = () => $('dialog-endgame').classList.remove('show');
  }

  function renderEndgameList() {
    const list = $('eg-list');
    const unlocked = Stats.unlockedLevel(G.myName);
    list.innerHTML = '';
    for (const lv of root.ENDGAMES.all()) {
      const cleared = Stats.isCleared(G.myName, lv.id);
      const locked = lv.id > unlocked;
      const item = document.createElement('div');
      item.className = 'eg-item' + (locked ? ' locked' : '') + (cleared ? ' cleared' : '');
      item.innerHTML =
        '<div class="eg-num">' + (cleared ? '✓' : lv.id) + '</div>' +
        '<div class="eg-info"><div class="eg-name">' + lv.name + '</div><div class="eg-diff">' + lv.diff + '</div></div>' +
        (locked ? '<div class="eg-lock">🔒 需通关前一关</div>' : '');
      if (!locked) {
        item.onclick = () => {
          SFX.S.click();
          $('dialog-endgame').classList.remove('show');
          startEndgame(lv.id);
        };
      }
      list.appendChild(item);
    }
  }

  function startEndgame(levelId) {
    const lv = root.ENDGAMES.get(levelId);
    if (!lv) return;
    jieqiAbortAI();
    hideJieqiPeek();
    G.gameType = 'chess';
    G.jq = null;
    G.mode = 'endgame';
    hideEvalBar();
    G.egLevel = levelId;
    G.mySeat = 1; G.aiSeat = -1;          // 玩家执红，AI 执黑防守
    G.aiLevel = 5;                        // 残局防守用最高档（负残局方全力挣扎）
    G.st = XQ.stateFromFEN(lv.fen);
    G.notations = [];
    G.rep = [];   // 重复局面/长将记录（每局重置）
    G.over = false; G.result = null; G.lastMove = null; G.mateType = null;
    G.clocks = { red: 900000, black: 900000 };
    G.clockWarned = false;
    FX.clear();
    ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
    $('ai-level-panel').style.display = '';
    $('offline-panel').style.display = 'none';
    $('net-panel').style.display = 'none';
    setChatVisible(false);
    $('btn-draw').style.display = 'none';
    $('btn-resign').style.display = '';
    $('eg-bar').classList.add('show');    $('eg-bar-title').textContent = '第' + lv.id + '关 · ' + lv.name + '（' + lv.diff + '）';
    $('eg-bar-tip').textContent = '💡 ' + lv.tip;
    $('room-code-hint').textContent = '残局闯关';
    setPlayerCards();
    updatePlayerInfo();
    // 名牌
    $('me-name').textContent = '你（红）';
    $('me-sub').textContent = '执红先行 · 将死黑方即通关';
    $('opp-name').textContent = 'AI 防守 · ' + lv.diff;
    $('opp-sub').textContent = '残局第' + lv.id + '关';
    $('me-clock').textContent = '∞';
    $('opp-clock').textContent = '∞';
    showScene('game');
    redraw();
    renderNotation();
    refreshClocks();
  }

  let openPvpDialog = null;   // bindPvpUI 中赋值；揭棋入口复用它打开联机弹窗
  function bindPvpUI() {
    let roomListTimer = null;
    /* 打开联机弹窗：gameType=null 普通象棋 / 'jieqi' 揭棋（Task 5 消费 G.pendingGameType） */
    openPvpDialog = (gameType) => {
      G.pendingGameType = gameType || null;
      $('pvp-name').value = G.myName || '';
      $('pvp-name').readOnly = !!G.loggedIn;
      $('dialog-pvp').classList.add('show');
      loadRooms();
      clearInterval(roomListTimer);
      roomListTimer = setInterval(() => {
        if (!$('dialog-pvp').classList.contains('show')) { clearInterval(roomListTimer); return; }
        loadRooms();
      }, 3000);
    };
    $('card-pvp').onclick = () => {
      SFX.S.click();
      openPvpDialog(null);
    };
    async function loadRooms() {
      try {
        const resp = await fetch('/api/rooms');
        const j = await resp.json();
        const box = $('room-list');
        if (!box) return;   // 当前弹窗没有房间列表区（旧版布局）
        if (!j.rooms || !j.rooms.length) { box.innerHTML = '<div class="room-empty">暂无等待中的房间——创建一个，等朋友从列表加入</div>'; return; }
        box.innerHTML = j.rooms.map(r =>
          '<div class="hist-item-style room-item" data-room="' + r.id + '">' +
          '<span class="rhost">房主：' + r.host + '</span>' +
          '<span class="rphase">房间 ' + r.id + (r.gameType === 'jieqi' ? ' · 🎴 揭棋' : '') + ' · 等待加入</span>' +
          '<button>加入</button></div>').join('');
        box.querySelectorAll('.room-item button').forEach((b, i) => {
          b.onclick = () => {
            SFX.S.click();
            /* 房间列表能看到玩法：从列表加入揭棋房时自动按揭棋 join，避免「玩法不匹配」 */
            G.pendingGameType = j.rooms[i].gameType === 'jieqi' ? 'jieqi' : null;
            startPvp('join', j.rooms[i].id);
            $('dialog-pvp').classList.remove('show');
          };
        });
      } catch (e) {
        const box = $('room-list');
        if (box) box.innerHTML = '<div class="room-empty">房间列表加载失败（服务器未响应）</div>';
      }
    }
    $('pvp-quick').onclick = () => { startPvp('quick'); };
    $('pvp-create').onclick = () => { startPvp('create'); };
    // 对局页内的房间码加入（联机等待界面直接输入对方房间码）
    $('btn-join-room').onclick = () => {
      const code = ($('room-join-input').value || '').trim().toUpperCase();
      if (code.length !== 4) { $('room-join-input').focus(); return; }
      SFX.S.click();
      G.netRoom = code;
      if (G.net && G.net.connected) G.net.join(code, G.myName, G.gameType);
      else startPvp('join', code);
    };
    $('pvp-join-show').onclick = () => { $('pvp-join-row').style.display = ''; };
    $('pvp-join').onclick = () => {
      const room = $('pvp-room').value.trim();
      if (room.length !== 4) { $('pvp-room').focus(); return; }
      startPvp('join', room);
    };
    /* emoji 表情条：点一下发到聊天，对方收到弹大气泡 */
    const EMOJIS = ['😂', '👍', '😅', '🤡', '😭', '💪', '🎉', '🍵'];
    (function bindEmojiBar() {
      const bar = $('emoji-bar');
      EMOJIS.forEach(em => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = em; b.title = '发送表情';
        b.onclick = () => {
          if (G.mode !== 'pvp' || !G.net || !G.net.connected) return;
          SFX.S.click();
          G.net.chat(em);
          chatAdd(G.myName || '我', em, G.mySeat);
        };
        bar.appendChild(b);
      });
    })();

    /* 互动动作统一播放：联机收到广播 / 人机本地点击都走这里 */
    function playAction(kind, seat, fromMe) {
      const senderSide = fromMe ? 'me' : 'opp';   // 气泡出现在发送者头像旁
      if (kind === 'like') {
        FX.cheer(senderSide, '👍 点赞');
        SFX.S.pop();
      } else if (kind === 'clap') {
        FX.cheer(senderSide, '👏 鼓掌');
        SFX.S.clap();
      } else if (kind === 'knock') {
        FX.cheer(fromMe ? 'opp' : 'me', '🔔 催一催');
        FX.shakeCard(fromMe ? 'opp' : 'me');
        SFX.S.bell();
      } else if (kind.indexOf('say-') === 0) {
        const SAY = {
          'say-haoqi': ['好棋', '好棋！'], 'say-miao': ['妙啊', '妙啊！'],
          'say-aiya': ['哎呀', '哎呀！'], 'say-chengrang': ['承让', '承让！'],
        };
        const hit = SAY[kind];
        if (hit) {
          FX.cheer(senderSide, hit[1]);
          SFX.voice(hit[0]);
        }
      } else {
        FX.action(kind, seat);
      }
    }

    /* AI 互动：吃子后偶尔说一句（12 秒内最多一次，30% 概率），避免每步都吵 */
    let aiTalkAt = 0;
    function aiMaybeTalk(type) {
      if (Date.now() - aiTalkAt < 12000) return;
      if (Math.random() > 0.3) return;
      aiTalkAt = Date.now();
      setTimeout(() => {
        if (G.mode !== 'pve' && G.mode !== 'endgame') return;
        if (type === 'praise') { FX.cheer('opp', '好棋！'); SFX.voice('好棋'); }
        else { FX.cheer('opp', '承让！'); SFX.voice('承让'); }
      }, 800);
    }

    /* 互动动作条：联机走服务端广播；人机/残局本地直接播放 */
    (function bindActionBar() {
      const cd = {};
      const SEL = '#action-bar button, #cheer-bar button, #say-bar button, #ai-action-bar button, #ai-say-bar button';
      document.querySelectorAll(SEL).forEach(btn => {
        btn.onclick = () => {
          const kind = btn.dataset.act || (btn.dataset.say ? 'say-' + btn.dataset.say : '');
          if (!kind) return;
          if (G.mode === 'pvp') {
            if (!G.net || !G.net.connected) return;
          } else if (G.mode !== 'pve' && G.mode !== 'endgame') {
            return;
          }
          if (cd[kind] && cd[kind] > Date.now()) return;
          SFX.S.click();
          if (G.mode === 'pvp') G.net.action(kind);
          else playAction(kind, G.mySeat, true);
          const wait = kind.indexOf('say-') === 0 ? 3000 : kind === 'knock' ? 4000
            : (kind === 'like' || kind === 'clap') ? 2000 : 5000;
          cd[kind] = Date.now() + wait;
          btn.disabled = true;
          const old = btn.textContent;
          const label = old.replace(/\s+\d+s$/, '');   // 单独存图标+文字，倒计时别把 emoji 抹掉
          const iv = setInterval(() => {
            const left = Math.ceil((cd[kind] - Date.now()) / 1000);
            if (left <= 0) { clearInterval(iv); btn.disabled = false; btn.textContent = old; }
            else btn.textContent = label + ' ' + left + 's';
          }, 200);
        };
      });
    })();

    /* 暂停保存：发起请求 → 对方同意后服务端写盘、房间销毁，7 天内可从「我的对局」恢复 */
    $('btn-pause').onclick = () => {
      if (G.mode !== 'pvp' || !G.net || !G.net.connected) return;
      if (G.over || G.roomStatus !== 'playing') { chatSys('对局未在进行中，无法暂停'); return; }
      SFX.S.click();
      G.net.pauseOffer();
      chatSys('已请求暂停，等待对方同意…');
    };
  }

  function startPvp(action, room) {
    if (!G.loggedIn) { FX.banner('请先在大厅登录（输个昵称即可）'); return; }
    const name = G.myName;
    G.myName = name;
    localStorage.setItem('xq-name', name);
    $('dialog-pvp').classList.remove('show');
    jieqiAbortAI();
    hideJieqiPeek();
    /* 揭棋入口点「联机对战」会预置 pendingGameType='jieqi'；其余入口一律普通象棋。
     * 玩法只在这里定一次：create/join/quick 都带同一个 gameType，进房后以服务端快照为准 */
    const wantType = G.pendingGameType === 'jieqi' ? 'jieqi' : 'xiangqi';
    G.pendingGameType = null;
    G.gameType = wantType;
    G.jq = null;
    G.pendingBackup = null;
    jqPvpMovePending = false;
    G.mode = 'pvp';
    G.resumingRoom = (action === 'resume');
    /* 手动进联机时清掉上次房间码：否则第一次 open 的 onceAuto 会拿旧存档房自动 join，
     * 与本次 create/join/quick 抢连接（resume 则把目标房固定下来） */
    G.netRoom = action === 'resume' ? room : null;
    try {
      if (action === 'resume') localStorage.setItem('xq-room', room);
      else localStorage.removeItem('xq-room');
    } catch (e) {}
    G.roomStatus = 'waiting';
    hideEvalBar();
    $('ai-level-panel').style.display = 'none';
    $('offline-panel').style.display = 'none';
    $('net-panel').style.display = '';
    setChatVisible(true);
    $('btn-draw').style.display = '';
    $('btn-resign').style.display = '';
    showScene('game');
    $('chat-log').innerHTML = '';
    $('room-code').textContent = '----';
    $('room-code-hint').textContent = '正在连接服务器…';
    $('net-status').textContent = '连接中';
    $('net-status').className = 'net-status';
    if (!G.net) {
      G.net = new Net();
      bindNetEvents();
      if (G.net.connectIfReady(doAction)) doAction();
    } else {
      if (G.net.connected) doAction();
      else if (G.net.connectIfReady(doAction)) doAction();
    }
    function doAction() {
      // 若已有等待中的 open 回调，避免重复触发
      doAction.done = true;
      // 复用已建立的连接时不会再触发 open，顶部「连接中」要在这里纠正
      if (G.net && G.net.connected) {
        $('net-status').textContent = '已连接';
        $('net-status').className = 'net-status ok';
      }
      doPvpAction(action, room);
    }
    if (G.net && !G.net.connected && !doAction.done) {
      // 兜底轮询（open 竞态时 connectIfReady 已注册回调；这里 8 秒内每 300ms 检查一次）
      const wait = setInterval(() => {
        if (G.net && G.net.connected) { clearInterval(wait); if (!doAction.done) doAction(); }
      }, 300);
      setTimeout(() => clearInterval(wait), 8000);
    }
  }

  function doPvpAction(action, room) {
    const gt = G.gameType === 'jieqi' ? 'jieqi' : 'xiangqi';
    if (action === 'quick') G.net.quick(G.myName, gt);
    else if (action === 'create') G.net.create(G.myName, gt);
    else if (action === 'join') G.net.join(room, G.myName, gt);
    else if (action === 'resume') {
      // 从「我的对局」恢复：房间可能已被服务端从内存删掉，resume-room 会按存档重建
      G.mode = 'pvp';
      $('net-panel').style.display = '';
      $('btn-ready').style.display = 'none';
      $('room-code').textContent = room;
      $('room-code-hint').textContent = '正在恢复暂停对局…';
      G.net.resumeRoom(room, G.myName);
    }
  }

  /* 联机场景按钮/标题按玩法刷新：暂停恢复时进房前还不知道是揭棋（要等 resumed 快照），
   * syncFromSnapshot 之后必须补一次，否则揭棋房会漏出「沙盘推演」且 mode-tag 不标揭棋 */
  function syncPvpChrome() {
    if (G.mode !== 'pvp') return;
    const jq = G.gameType === 'jieqi';
    $('btn-sandbox').style.display = jq ? 'none' : '';
    $('btn-history-jq').style.display = jq ? '' : 'none';
    $('btn-hint').style.display = 'none';   // 联机支招只走 H 快捷键
    $('btn-undo').style.display = jq ? 'none' : '';   // 揭棋不能悔棋
    $('mode-tag').textContent = jq ? '局域网联机 · 揭棋' : '局域网联机';
  }

  /* 服务端权威局面 → 本地状态。揭棋必须用 stateFromJieqi 重建：
   * hidden 整张覆盖（单清 flip.sq 会漏掉暗子起手格），G.jq.hidden 与 st.jq.hidden 共享同一份数组。 */
  function applyServerPosition(m) {
    hideJieqiPeek();
    jieqiHintCancel();
    const type = (m && m.gameType) || G.gameType || 'xiangqi';
    G.gameType = type === 'jieqi' ? 'jieqi' : 'xiangqi';
    if (G.gameType === 'jieqi') {
      const st = XQJ.stateFromJieqi(m.fen, m.hidden || []);
      G.st = st;
      G.jq = { hidden: st.jq.hidden, layout: null, idlePlies: 0 };
    } else {
      G.st = XQ.stateFromFEN(m.fen);
      G.jq = null;
    }
    syncPvpChrome();
  }

  function syncFromSnapshot(msg) {
    // joined/created/rejoined/room 快照
    applyServerPosition(msg);
    G.notations = (msg.notations || []).slice();
    G.lastMove = msg.lastMove || null;
    G.over = msg.status === 'over';
    G.result = msg.result || null;
    if (msg.status) G.roomStatus = msg.status;
    if (msg.clocks) G.clocks = { red: msg.clocks.red, black: msg.clocks.black };
    // 座位
    const myId = G.net.myId;
    let seat = 0;
    if (msg.red && msg.red.id === myId) seat = 1;
    if (msg.black && msg.black.id === myId) seat = -1;
    if (seat) G.mySeat = seat;
    const myRed2 = G.mySeat === 1;
    G.myAvatar = (myRed2 ? (msg.red && msg.red.avatar) : (msg.black && msg.black.avatar)) || G.myAvatar || '🧑';
    G.oppAvatar = (myRed2 ? (msg.black && msg.black.avatar) : (msg.red && msg.red.avatar)) || '🧑';
    setPlayerCards();
    // 名牌
    const myRed = G.mySeat === 1;
    const oppName = myRed ? (msg.black && msg.black.name) : (msg.red && msg.red.name);
    $('me-name').textContent = (G.myName || '你') + (myRed ? '（红）' : '（黑）');
    $('opp-name').textContent = oppName ? oppName + (myRed ? '（黑）' : '（红）') : '等待对手…';
    $('opp-sub').textContent = msg.status === 'waiting' ? '等待对手加入' : (msg.black && msg.red ? '在线对弈中' : '对手掉线…');
    if (msg.status !== 'over') $('me-sub').textContent = '执' + (myRed ? '红先行' : '黑后行');
    if (msg.room) {
      G.netRoom = msg.room;
      try { localStorage.setItem('xq-room', msg.room); } catch (e) {}
      $('room-code').textContent = msg.room;
      $('room-code-hint').textContent = msg.status === 'waiting'
        ? (G.gameType === 'jieqi' ? '🎴 揭棋房 · 把「🔗 复制邀请链接」发给朋友，打开即可加入' : '把「🔗 复制邀请链接」发给朋友，打开即可加入')
        : (G.gameType === 'jieqi' ? '🎴 揭棋房已建立' : '房间已建立');
    }
    redraw();
    renderNotation();
    refreshClocks();
  }

  function bindNetEvents() {
    const net = G.net;

    /* 电脑对手按钮：等待中显示（仅房主），开局后隐藏；揭棋房没有 AI 对手（服务端也拒绝） */
    const shareable = !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    function inviteUrl() {
      return location.origin + '/?room=' + (G.netRoom || $('room-code').textContent || '') +
        (G.gameType === 'jieqi' ? '&type=jieqi' : '');
    }
    function refreshInvite(m) {
      const btn = $('btn-invite');
      if (!btn) return;
      const waiting = m && m.status === 'waiting' && !(m.red && m.red.id && m.black && m.black.id);
      const isHost = m && m.red && m.red.id && m.red.id === net.myId;
      btn.style.display = (waiting && isHost && shareable) ? '' : 'none';
    }
    function refreshAIButton(m) {
      const btn = $('btn-add-ai');
      if (!btn) return;
      const waiting = m && m.status === 'waiting' && !(m.red && m.red.id && m.black && m.black.id);
      const isHost = m && m.red && m.red.id && m.red.id === net.myId;
      const jq = m && m.gameType === 'jieqi';
      btn.style.display = (waiting && isHost && !jq) ? '' : 'none';
    }
    net.on('created', refreshAIButton);
    net.on('created', refreshInvite);
    net.on('room', refreshAIButton);
    net.on('room', refreshInvite);
    $('btn-invite').onclick = async () => {
      const link = inviteUrl();
      try { await navigator.clipboard.writeText(link); }
      catch (e) {
        const ta = document.createElement('textarea');
        ta.value = link;
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      $('btn-invite').textContent = '✓ 链接已复制，发给朋友吧';
      setTimeout(() => { $('btn-invite').textContent = '🔗 复制邀请链接'; }, 2000);
    };
    net.on('ai-added', (m) => chatSys('已添加电脑对手：' + (m.name || '皮卡鱼')));
    $('btn-add-ai').onclick = () => {
      SFX.S.click();
      net.send({ t: 'add-ai' });
      $('btn-add-ai').style.display = 'none';
    };

    net.on('created', (m) => { syncFromSnapshot(m); chatSys('房间已创建，等待对手…'); });
    net.on('joined', (m) => { syncFromSnapshot(m); refreshAIButton(m); refreshInvite(m); refreshReady(m); });
    net.on('readying', (m) => {
      syncFromSnapshot(m);
      refreshReady(m.ready);
      if (G.resumingRoom) $('room-code-hint').textContent = '暂停对局：双方点「继续对局」即可接着下';
    });
    net.on('ready-update', (m) => refreshReady(m.ready));
    /* 恢复暂停对局：服务端按存档重建房间。首位恢复者拿到 waiting 快照，
     * 两位到齐后会再收到 readying（走上面的既有准备流程） */
    net.on('resumed', (m) => {
      syncFromSnapshot(m);
      if (m.status === 'readying') refreshReady(m.ready);
      else $('btn-ready').style.display = 'none';   // 还差一位：先等对方从「我的对局」进入
      const aiBtn = $('btn-add-ai');
      if (aiBtn) aiBtn.style.display = 'none';      // 恢复局禁止添加电脑
      const inviteBtn = $('btn-invite');
      if (inviteBtn) inviteBtn.style.display = 'none';   // 只允许原两位玩家，别发邀请
      $('room-code-hint').textContent = '暂停对局：双方点「继续对局」即可接着下';
      chatSys('已进入暂停对局，等待双方到齐…');
    });
    $('btn-ready').onclick = () => {
      SFX.S.click();
      net.send({ t: 'ready', on: !G.myReady });
    };
    function refreshReady(ready) {
      const btn = $('btn-ready');
      if (!btn) return;
      if (G.mode !== 'pvp' || !ready || G.over) { btn.style.display = 'none'; return; }
      const myKey = G.mySeat === 1 ? '1' : '-1';
      const oppKey = G.mySeat === 1 ? '-1' : '1';
      const act = G.resumingRoom ? '继续对局' : '准备开局';
      G.myReady = !!ready[myKey];
      btn.style.display = '';
      btn.disabled = !!ready[myKey];
      btn.textContent = ready[myKey]
        ? '⌛ 已准备，等待对方…'
        : (ready[oppKey] ? '✅ 对方已准备，点击' + act : (G.resumingRoom ? '▶ 继续对局' : '✅ 准备开局'));
    }
    net.on('rejoined', (m) => { syncFromSnapshot(m); chatSys('已重新连接'); refreshAIButton(m); refreshInvite(m); });
    net.on('start', (m) => {
      const aiBtn = $('btn-add-ai');
      if (aiBtn) aiBtn.style.display = 'none';
      const readyBtn = $('btn-ready');
      if (readyBtn) readyBtn.style.display = 'none';
      const resumed = !!G.resumingRoom;
      G.resumingRoom = false;
      G.roomStatus = 'playing';
      applyServerPosition(m);
      if (G.gameType === 'jieqi') { G.eatenJq = { mine: [], opp: [] }; renderEaten(); }   // 恢复局随后由服务端补发 eaten
      // 恢复局带 notations/lastMove，普通开局为空 → 两者都能正确还原
      G.notations = (m.notations || []).slice();
      G.over = false; G.result = null; G.lastMove = m.lastMove || null; G.mateType = null;
      G.clocks = { red: m.clocks.red, black: m.clocks.black };
      jqPvpMovePending = false;
      // 换先手重开后座位可能变化：按 playerId 重新判定
      if (m.redId && m.blackId) {
        if (m.redId === net.myId) G.mySeat = 1;
        else if (m.blackId === net.myId) G.mySeat = -1;
      }
      G.myAvatar = (G.mySeat === 1 ? m.redAvatar : m.blackAvatar) || G.myAvatar || '🧑';
      G.oppAvatar = (G.mySeat === 1 ? m.blackAvatar : m.redAvatar) || '🧑';
      setPlayerCards();
      const myRed = G.mySeat === 1;
      $('me-name').textContent = (G.myName || '你') + (myRed ? '（红）' : '（黑）');
      $('opp-name').textContent = (myRed ? m.black : m.red) + (myRed ? '（黑）' : '（红）');
      $('opp-sub').textContent = '在线对弈中';
      $('me-sub').textContent = '在线对弈中';
      $('room-code-hint').textContent = G.gameType === 'jieqi' ? '🎴 揭棋对局进行中' : '对局进行中';
      FX.clear();
      ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
      redraw();
      renderNotation();
      refreshClocks();
      chatSys((resumed ? '暂停对局已恢复，' : '对局开始，') + '红方先行' + (G.mySeat === 1 ? '，你执红' : '，你执黑'));
      startLocalClock();
    });
    net.on('eaten', (m) => {
      /* 服务端按视角裁剪：mine 里暗子也带真实身份；opp 里自己暗子被吃只有 dark 标记 */
      G.eatenJq = { mine: m.mine || [], opp: m.opp || [] };
      renderEaten();
    });
    net.on('move', (m) => {
      board.clearHint();   // 新一步到来：旧的支招箭头 / 看子水印作废
      hideJieqiPeek();
      if (G.gameType === 'jieqi') {
        /* 揭棋：客户端不持有 layout，本地乐观更新会把翻开子显示成占位角色（错身份），
         * 所以联机揭棋不做乐观走子，一律等服务端广播后整张 hidden + FEN 重建。
         * 吃暗子时广播 cap=0（不泄漏身份），动画用「吃前有效棋面」的占位角色画背面残影。 */
        const prevSt = G.st;
        const wasDarkCap = !!(prevSt && prevSt.jq && prevSt.jq.hidden[m.to]);
        const capVisible = wasDarkCap ? (prevSt.board[m.to] || 0) : (m.cap || 0);
        applyServerPosition({ gameType: 'jieqi', fen: m.fen, hidden: m.hidden });
        jqPvpMovePending = false;
        G.notations.push(m.notation);
        G.lastMove = { from: m.from, to: m.to };
        redraw({ animate: true, captured: capVisible });
        if (m.flip && m.flip.sq != null) setTimeout(() => board.flashFlip(m.flip.sq), 220);
        FX.ripple(board.xy(m.to));
        SFX.S.drop();
        if (m.flip) setTimeout(() => SFX.S.flip(), 230);
        if (capVisible !== 0) {
          setTimeout(() => { FX.slash(board.xy(m.to)); SFX.S.capture(); }, 130);
          setTimeout(() => FX.eatWord(board.xy(m.to)), 180);
        }
      } else {
        // 若是自己走的（本地已乐观应用），跳过重复应用
        const isMine = G.lastMove && G.lastMove.from === m.from && G.lastMove.to === m.to;
        if (isMine && G.pendingBackup) { G.pendingBackup = null; }
        if (!isMine) {
          // 服务器权威：从 FEN 重建再播放动画
          G.st = XQ.stateFromFEN(m.fen);
          G.notations.push(m.notation);
          G.lastMove = { from: m.from, to: m.to };
          const cap = m.cap || 0;
          redraw({ animate: true, captured: cap });
          const toXY = board.xy(m.to);
          FX.ripple(toXY);
          SFX.S.drop();
          if (cap !== 0) { setTimeout(() => { FX.slash(board.xy(m.to)); SFX.S.capture(); }, 130); }
        }
      }
      if (m.clocks) G.clocks = { red: m.clocks.red, black: m.clocks.black };
      if (m.checked) { setTimeout(() => { FX.banner('将军！', { cls: 'check' }); SFX.S.check(); }, 300); setTimeout(() => SFX.voice('将军'), 680); }
      renderNotation();
      refreshClocks();
      if (m.end) finishGame(m.end.winner, m.end.reason, m.end.mateType);
      G.clockWarned = false;
    });
    net.on('clock', (m) => {
      if (m.clocks) {
        G.clocks = { red: m.clocks.red, black: m.clocks.black };
        refreshClocks();
        warnClock();
      }
    });
    net.on('end', (m) => {
      if (G.over) return;
      G.over = true;
      G.roomStatus = 'over';
      G.clocks = m.clocks || G.clocks;
      finishGame(m.winner, m.reason, m.mateType);
      refreshClocks();
    });
    net.on('rematch-offer', (m) => {
      if (m.from === net.myId) return;
      SFX.S.ask();
      chatSys('对方请求再来一局（换先手），点击「再来一局」按钮确认');
    });
    net.on('error', (m) => {
      const err = m.error || '';
      /* 揭棋 H 支招失败：服务端明确说引擎/支招不可用，或请求挂起时收到错误 →
       * 立即改用本机内置引擎对当前有效棋面出招（暗子按占位角色），并注明「本机引擎」 */
      if (jieqiHintReq && /引擎|支招/.test(err)) {
        jieqiHintFallback(jieqiHintReq);
        return;
      }
      if (/引擎|支招/.test(err) && G.gameType === 'jieqi' && G.mode === 'pvp') return;   // 过期支招回包，别刷系统消息
      chatSys('⚠ ' + (err || '未知错误'));
      if (G.viaInvite && /不存在|已满|结束/.test(err)) {
        G.viaInvite = false;
        try { FX.banner('房间不存在或已开始，请联系邀请人重新发送链接', { hold: 3000 }); } catch (e2) {}
      }
      // 本地乐观走子被拒 → 回滚；揭棋不做乐观更新，只需解除送子锁
      if (G.pendingBackup && /轮到|合法/.test(err)) {
        G.st = XQ.stateFromFEN(G.pendingBackup.fen);
        G.notations = G.pendingBackup.notations;
        G.lastMove = G.pendingBackup.lastMove;
        G.pendingBackup = null;
        redraw();
        renderNotation();
      }
      if (/轮到|合法|未在|不是本局/.test(err)) jqPvpMovePending = false;
    });
    net.on('chat', (m) => {
      if (m.seat === G.mySeat) return;   // 自己发的本地已 echo，服务端广播回来不再重复显示/弹气泡
      chatAdd(m.from, m.text, m.seat);
      const t = String(m.text || '');
      if ([...t].length <= 2 && /\p{Extended_Pictographic}/u.test(t)) {
        FX.emojiBubble(t);
      }
    });
    net.on('action', (m) => playAction(m.kind, m.seat, m.seat === G.mySeat));
    net.on('draw-offer', (m) => {
      if (m.from === net.myId) { chatSys('已发出求和请求'); return; }
      SFX.S.ask();
      showConfirm('draw', '对方求和，是否同意？');
    });
    net.on('draw-decline', () => { chatSys('对方拒绝了求和'); hideConfirm(); });
    net.on('undo-offer', (m) => {
      if (m.from === net.myId) { chatSys('已发出悔棋请求'); return; }
      SFX.S.ask();
      showConfirm('undo', '对方请求悔棋，是否同意？');
    });
    net.on('undo-decline', () => { chatSys('对方拒绝了悔棋'); hideConfirm(); });
    net.on('undo', (m) => {
      applyServerPosition({ gameType: G.gameType, fen: m.fen, hidden: m.hidden });
      jqPvpMovePending = false;
      G.notations = (m.notations || []).slice();
      G.lastMove = m.lastMove || null;
      G.over = false; G.result = null;
      FX.clear();
      board.clearHint();
      redraw();
      renderNotation();
      refreshClocks();
      chatSys('悔棋成功，退回两步');
      $('notation-panel') && document.querySelector('.notation-panel').classList.add('undo-flash');
      setTimeout(() => document.querySelector('.notation-panel').classList.remove('undo-flash'), 1600);
    });
    /* ---------- 揭棋：吃暗子私密提示 / D 看子 / H 支招 ---------- */
    net.on('jieqi-capture', (m) => {
      if (G.gameType !== 'jieqi' || G.mode !== 'pvp') return;
      const ch = m && m.piece ? XQ.pieceChar(m.piece) : '暗子';
      chatSys('🎯 你吃掉了暗子：' + ch);
    });
    net.on('jieqi-peek-result', (m) => {
      if (G.gameType !== 'jieqi' || G.mode !== 'pvp') return;
      showJieqiPeek(m && m.layout);
    });
    net.on('jieqi-hint-result', (m) => {
      const req = jieqiHintReq;
      if (!req) return;
      jieqiHintCancel();
      if (!m || m.from == null || m.to == null) return;
      if (G.over || G.gameType !== 'jieqi' || G.mode !== 'pvp' || XQ.toFEN(G.st) !== req.fen) return;
      board.showHint(m.from, m.to);
      const notation = m.notation || XQJ.moveToChineseJ(G.st, XQ.encode(m.from, m.to));
      if (m.score != null) {
        $('evalbar').style.display = 'block';
        setEvalBar(m.score, 'cp', G.mySeat);
      }
      showHintToast('🤫 皮卡鱼建议：<b>' + notation + '</b><span class="sub">暗子按占位角色计算' +
        (m.score != null ? ' · ' + hintScoreText(m.score) + ' · 胜率 ' + winRateText(m.score) + '%' : '') +
        '</span>');
      SFX.S.ask();
    });
    /* ---------- 暂停保存 / 恢复 ---------- */
    net.on('pause-offer', () => {
      SFX.S.ask();
      showConfirm('pause', '对方想暂停保存这局（棋局存档 7 天），同意吗？');
    });
    net.on('pause-decline', () => { hideConfirm(); chatSys('对方拒绝了暂停'); });
    net.on('paused', () => {
      hideConfirm();
      G.myReady = false;
      G.roomStatus = 'lobby';
      G.resumingRoom = false;
      G.netRoom = null;   // 服务端房间已销毁，清掉房间码避免断线重连时自动 join
      try { localStorage.removeItem('xq-room'); } catch (e) {}   // 防止之后带旧 ?room= 邀请链接误 join 已销毁房间
      abandonChessGame();  // 内含 FX.clear()，横幅放在它之后才不会被清掉
      FX.banner('对局已保存', { hold: 1200 });
      showScene('lobby');
      updateLobbyNet();
      renderStatsPanel();
      renderMyGames();
    });
    /* 写盘失败：暂停没成，对局继续（服务端不清房、不断线） */
    net.on('pause-failed', () => {
      hideConfirm();
      FX.banner('保存失败，对局已继续', { hold: 1600 });
      chatSys('暂停保存失败，对局继续');
    });
    net.on('peer-offline', () => {
      $('opp-sub').textContent = '⚠ 对手掉线（60 秒内可重连）';
      chatSys('对手掉线');
    });
    net.on('peer-online', () => {
      $('opp-sub').textContent = '在线对弈中';
      chatSys('对手回来了');
    });
    net.on('close', (m) => {
      $('net-status').textContent = '连接断开，自动重连中…';
      $('net-status').className = 'net-status bad';
      if (G.mode === 'pvp' && G.netRoom) {
        chatSys('与服务器断开，正在重连…');
      }
    });
    net.on('open', () => {
      $('net-status').textContent = '已连接';
      $('net-status').className = 'net-status ok';
      if (G.mode === 'pvp' && G.netRoom && net.wasConnected) {
        net.join(G.netRoom, G.myName);   // 凭 playerId 重连
      }
      net.wasConnected = true;
    });
    // 页面刷新后：若上次在对局房间，自动重连并恢复联机界面
    net.on('open', function onceAuto() {
      net.off && net.off('open', onceAuto);
      const params = (() => { try { return new URLSearchParams(location.search); } catch (e) { return null; } })();
      const urlRoom = ((params && params.get('room')) || '').toUpperCase();
      const urlJieqi = !!(params && params.get('type') === 'jieqi');
      const savedRoom = (() => { try { return localStorage.getItem('xq-room'); } catch (e) { return null; } })();
      const target = urlRoom || savedRoom;
      if (urlRoom) {
        G.viaInvite = true;
        try { history.replaceState(null, '', location.pathname); } catch (e) {}   // 用完即清，防刷新循环
      }
      if (target && !G.netRoom && G.mode !== 'pvp') {
        // 恢复 pvp 场景（保存的房间在服务器上可能已结束/消失，凭 playerId 重连失败则留在原处）
        // 玩法以服务端 rejoined 快照为准；邀请链接带 &type=jieqi 时先按揭棋态进入，
        // 否则服务端会按普通房校验报「房间玩法不匹配」。缺省先回到普通象棋态，
        // 避免把人机揭棋局拖进联机状态（刷新人机揭棋残局只会失败并留在原处）。
        const inviteType = urlRoom && urlJieqi ? 'jieqi' : 'xiangqi';
        G.gameType = inviteType;
        G.jq = null;
        G.pendingGameType = null;
        net.setGameType(inviteType);
        G.mode = 'pvp';
        hideEvalBar();
        G.netRoom = target;
        G.myName = G.myName || localStorage.getItem('xq-name') || '玩家';
        $('ai-level-panel').style.display = 'none';
        $('offline-panel').style.display = 'none';
        $('net-panel').style.display = '';
        setChatVisible(true);
        $('btn-draw').style.display = '';
        $('btn-resign').style.display = '';
        showScene('game');
        $('room-code').textContent = target;
        $('room-code-hint').textContent = inviteType === 'jieqi' ? '🎴 正在恢复揭棋对局…' : '正在恢复对局…';
        net.join(target, G.myName, inviteType);
      } else if (G.mode === 'pvp' && savedRoom && !G.netRoom) {
        G.netRoom = savedRoom;
        net.join(savedRoom, G.myName);
      }
    });
    net.on('net-error', () => {
      $('net-status').textContent = '无法连接服务器';
      $('net-status').className = 'net-status bad';
    });
  }

  function startLocalClock() {
    // 本地 200ms 心跳显示（服务器 10s 校准一次）
    if (G.clockTimer) clearInterval(G.clockTimer);
    G.clockTimer = setInterval(() => {
      if (G.mode !== 'pvp' || G.over) return;
      const el = 200;
      const turnRed = G.st.turn === 1;
      if (turnRed) G.clocks.red = Math.max(0, G.clocks.red - el);
      else G.clocks.black = Math.max(0, G.clocks.black - el);
      refreshClocks();
      warnClock();
    }, 200);
  }

  function warnClock() {
    const myRed = G.mySeat === 1;
    const mine = myRed ? G.clocks.red : G.clocks.black;
    if (mine < 30000 && !G.clockWarned && !G.over) {
      G.clockWarned = true;
      SFX.S.warn();
      FX.banner('注意时间', { cls: 'check', hold: 1100 });
    }
  }

  function chatAdd(who, text, seat) {
    const log = $('chat-log');
    const div = document.createElement('div');
    div.innerHTML = `<span class="who ${seat === 1 ? 'red' : 'black'}">${escapeHtml(who)}：</span>${escapeHtml(text)}`;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
  function chatSys(text) {
    const log = $('chat-log');
    if (!log) return;
    const div = document.createElement('div');
    div.className = 'sys';
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------- 求和/悔棋确认条 ---------- */
  function showConfirm(kind, text) {
    G.pendingConfirm = kind;
    $('confirm-txt').textContent = text;
    $('confirm-bar').classList.add('show');
  }
  function hideConfirm() {
    G.pendingConfirm = null;
    $('confirm-bar').classList.remove('show');
  }
  $('confirm-yes').onclick = () => {
    SFX.S.click();
    const kind = G.pendingConfirm;
    hideConfirm();
    if (kind === 'draw') G.net.drawAccept(true);
    else if (kind === 'undo') G.net.undoAccept(true);
    else if (kind === 'pause') G.net.pauseAccept();
  };
  $('confirm-no').onclick = () => {
    SFX.S.click();
    const kind = G.pendingConfirm;
    hideConfirm();
    if (kind === 'draw') G.net.drawAccept(false);
    else if (kind === 'undo') G.net.undoAccept(false);
    else if (kind === 'pause') G.net.pauseDecline();
  };

  /* ---------- 通用操作按钮 ---------- */
  /* 线下模式悔棋一手（终局后也可用：拆掉结算浮层接着走，模拟对弈不设死局） */
  function undoOfflinePly() {
    if (G.mode !== 'offline' || !G.notations.length) return false;
    SFX.S.click();
    G.suggestToken++;
    XQ.unmake(G.st);
    G.notations.pop();
    G.offlineLog.pop();
    if (G.rep) G.rep.length = Math.min(G.rep.length, G.notations.length);   // 悔棋同步裁掉重复局面记录
    G.over = false; G.result = null; G.lastMove = null; G.mateType = null;
    G.offlineFinalFEN = null;
    FX.clear();
    board.clearHint();
    ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
    $('opp-sub').textContent = '真实棋友 · 录入其着法';
    $('me-sub').textContent = '执' + (G.mySeat === 1 ? '红先行' : '黑后行') + ' · AI 全力支招';
    redraw();
    renderNotation();
    refreshClocks();
    /* 自动替走模式：悔棋后暂停，由用户确认是否重算（避免与实体棋盘动作打架） */
    if ($('autopilot').checked) {
      G.autopilotPaused = true;
      if (!G.over && G.st.turn === G.mySeat) showPausedUI();
      else setOfflineWait();
    } else {
      afterOfflineMove();
    }
    return true;
  }

  $('btn-undo').onclick = () => {
    if (G.gameType === 'jieqi') return;   // 揭棋不能悔棋（按钮已隐藏，双保险）
    if (G.mode === 'offline') {
      undoOfflinePly();
      return;
    }
    if (G.mode === 'pve' || G.mode === 'endgame') {
      if (G.notations.length === 0) return;
      SFX.S.click();
      const jq = G.gameType === 'jieqi' && G.st.jq;
      if (jq) jieqiAbortAI();                 // 作废进行中的采样批次并解锁棋盘
      const steps = (G.st.turn === G.mySeat) ? 2 : 1;  // 轮到我→撤对方+我；轮到 AI→撤我的
      const n = Math.min(steps, G.notations.length);
      for (let i = 0; i < n; i++) {
        if (jq) {
          XQJ.unmakeJ(G.st);                  // 揭棋必须用 unmakeJ（恢复 hidden/layout 相关撤销信息）
          if (G.jq.knowStack.length) G.jq.know = G.jq.knowStack.pop();
        } else {
          XQ.unmake(G.st);
        }
        G.notations.pop();
      }
      if (G.rep) G.rep.length = Math.min(G.rep.length, G.notations.length);   // 悔棋同步裁掉重复局面记录
      G.over = false; G.result = null; G.lastMove = null; G.mateType = null;
      FX.clear();
      board.clearHint();
      hideJieqiPeek();
      ['btn-undo', 'btn-resign', 'btn-draw'].forEach(id => $(id).disabled = false);
      if (jq) updatePlayerInfo();   // 揭棋恢复「AI · 难度」；残局的专用名牌保持原样
      redraw();
      renderNotation();
      refreshClocks();
      $('ai-info').textContent = '';
      G.thinkToken++;   // 作废标准 AI 计算
      if (jq) setTimeout(() => maybeJieqiAI(), 0);
      else maybeAI();
    } else if (G.mode === 'pvp') {
      if (!G.net || !G.net.connected) return;
      SFX.S.click();
      G.net.undoOffer();
    }
  };

  $('btn-restart').onclick = () => {
    SFX.S.click();
    if (G.mode === 'offline') startOffline(G.mySeat);
    else if (G.mode === 'pve') {
      if (G.gameType === 'jieqi') startJieqiPve(G.mySeat, G.aiLevel);
      else resetGame();
    } else if (G.mode === 'pvp') {
      // 联机重开：退房再建房太粗暴——由服务器实现 rematch 可扩展；这里提示
      chatSys('联机模式请通过房间码重新开局（当前版本）');
    }
  };

  $('btn-resign').onclick = () => {
    if (G.over) return;
    /* 揭棋规则：认输/求和须开局 7 回合（14 步）后；服务端也会再拦一次 */
    if (G.gameType === 'jieqi' && G.mode === 'pvp' && G.notations.length < 14) {
      showHintToast('揭棋开局 7 回合后才能认输或求和', 2500);
      return;
    }
    if (G.mode === 'pve') {
      SFX.S.click();
      finishGame(G.aiSeat, 'resign');
    } else if (G.mode === 'pvp') {
      if (!G.net || !G.net.connected) return;
      SFX.S.click();
      G.net.resign();
    }
  };

  $('btn-draw').onclick = () => {
    if (G.mode !== 'pvp' || G.over) return;
    if (G.gameType === 'jieqi' && G.notations.length < 14) {
      showHintToast('揭棋开局 7 回合后才能认输或求和', 2500);
      return;
    }
    if (!G.net || !G.net.connected) return;
    SFX.S.click();
    G.net.drawOffer();
  };


  /* 支招评分 → 玩家视角人话解读 */
  function hintScoreText(score) {
    // 引擎分是'当前行棋方'视角；支招在你回合算 → 分数就是你的视角
    if (score > 29000) return '即将绝杀对方！';
    if (score < -29000) return '⚠ 已被对方算出杀棋，这步只能拖延，建议直接认输或悔棋';
    if (score > 900) return '大优（领先约一个车）';
    if (score > 400) return '明显占优';
    if (score > 100) return '略占上风';
    if (score > -100) return '局面均势';
    if (score > -400) return '略微落后';
    if (score > -900) return '明显劣势，注意防守';
    return '大劣（落后约一个车），稳住阵脚';
  }

  /* ---------- 支招：大师档引擎给当前局面算最佳着法 ---------- */
  /* ---------- 皮卡鱼助理（联机专用）：只在本机显示建议，不写聊天、对方无感 ---------- */
  let hintToastTimer = null;
  function showHintToast(html, hold) {
    const el = $('hint-toast');
    if (!el) return;
    el.innerHTML = html;
    el.style.display = '';
    el.onclick = () => { el.style.display = 'none'; };
    if (hintToastTimer) clearTimeout(hintToastTimer);
    hintToastTimer = setTimeout(() => { el.style.display = 'none'; }, hold || 9000);
  }

  let pvpHintBusy = false;
  async function pvpHint() {
    if (G.over) { showHintToast('对局已结束', 3000); return; }
    if (!G.net || !G.net.connected) { showHintToast('还没连上服务器', 3000); return; }
    if (G.st.turn !== G.mySeat) { showHintToast('🤫 轮到你走的时候再帮你算', 3000); return; }
    if (pvpHintBusy) return;
    pvpHintBusy = true;
    const fen = XQ.toFEN(G.st);
    // 整盘着法历史（重复局面判定，和线下辅助同一套格式）
    const sqU = (sq) => 'abcdefghi'[sq % 9] + (9 - ((sq / 9) | 0));
    const hist = [];
    for (let i = 0; i < G.st.ply; i++) {
      const m = G.st.histM[i];
      hist.push(sqU(m >>> 7) + sqU(m & 127));
    }
    showHintToast('🤖 皮卡鱼思考中…', 60000);
    try {
      let done = false;
      try {
        const resp = await fetch('/api/bestmove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fen, movetime: 2500, hist }),
        });
        if (resp.ok) {
          const j = await resp.json();
          if (j.legal && j.from != null && !G.over && XQ.toFEN(G.st) === fen) {
            board.showHint(j.from, j.to);
            const notation = j.notation || XQ.moveToChinese(G.st, XQ.encode(j.from, j.to));
            $('evalbar').style.display = 'block';
            setEvalBar(j.score, j.kind, G.mySeat);
            showHintToast('🤫 皮卡鱼建议：<b>' + notation + '</b><span class="sub">' + hintScoreText(j.score) + ' · 胜率 ' + winRateText(j.score) + '%</span>');
            SFX.S.ask();
            done = true;
          }
        }
      } catch (e) { /* 服务器不可用 → 内置兜底 */ }
      if (done) return;
      if (G.over || XQ.toFEN(G.st) !== fen) return;
      const r = await aiWorkerCall(G.st, 5, 4000, 20, false);
      if (!r || !r.move) { showHintToast('支招失败，再试一次', 3000); return; }
      if (G.over || XQ.toFEN(G.st) !== fen) return;
      board.showHint(r.move.from, r.move.to);
      const notation = XQ.moveToChinese(G.st, (r.move.from << 7) | r.move.to);
      $('evalbar').style.display = 'block';
      setEvalBar(r.score, 'cp', G.mySeat);
      showHintToast('🤫 建议【内置引擎】：<b>' + notation + '</b><span class="sub">' + hintScoreText(r.score) + '</span>');
      SFX.S.ask();
    } finally {
      pvpHintBusy = false;
    }
  }
  /* ---------- 揭棋 D 键看子 / H 键支招（本机 PVE） ---------- */
  let jieqiPeekTimer = null;
  function hideJieqiPeek() {
    if (jieqiPeekTimer) { clearTimeout(jieqiPeekTimer); jieqiPeekTimer = null; }
    const cv = $('jieqi-peek');
    if (!cv) return;
    cv.style.display = 'none';
    const ctx = cv.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
  }

  /* 走子后收起支招残留：棋盘箭头、D 看子水印、「支招中」提示（局面已变，结果作废） */
  function clearJieqiHintUI() {
    board.clearHint();
    hideJieqiPeek();
    const el = $('hint-toast');
    if (el && /支招中/.test(el.innerHTML)) el.style.display = 'none';
  }

  /* 2 秒水印：在棋盘上叠加每个暗子格的真实字，只读不改状态。
   * layout 可显式传入（联机 peek 回包，仅请求者本人收到）；缺省用 PVE 本机 layout。
   * 只画 hidden==1 的格子：已翻开的明子不再打身份水印。 */
  function showJieqiPeek(layout) {
    if (G.gameType !== 'jieqi' || !G.st || !G.st.jq) return;
    const map = layout || (G.jq && G.jq.layout);
    if (!map) return;
    const cv = $('jieqi-peek');
    if (!cv) return;
    const CW = 604, CH = 668;
    if (cv.width !== CW * 2) { cv.width = CW * 2; cv.height = CH * 2; }
    const ctx = cv.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, CW, CH);
    ctx.save();
    ctx.fillStyle = 'rgba(20,12,4,.72)';
    ctx.fillRect(0, 0, CW, 34);
    ctx.fillStyle = '#ffd76a';
    ctx.font = '600 18px "KaiTi", "STKaiti", serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('👁 天眼 · 暗子身份（仅本机可见，2 秒）', CW / 2, 17);
    ctx.restore();
    const hidden = G.st.jq.hidden;
    for (let sq = 0; sq < 90; sq++) {
      if (!hidden[sq]) continue;
      const p = map[sq];
      if (!p) continue;
      const { x, y } = board.xy(sq);
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, 17, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,246,220,.92)'; ctx.fill();
      ctx.strokeStyle = p > 0 ? 'rgba(176,48,36,.9)' : 'rgba(28,28,40,.9)';
      ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = p > 0 ? '#c0271d' : '#141420';
      ctx.font = '700 22px "KaiTi", "STKaiti", serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(XQ.pieceChar(p), x, y + 1);
      ctx.restore();
    }
    cv.style.display = 'block';
    if (jieqiPeekTimer) clearTimeout(jieqiPeekTimer);
    jieqiPeekTimer = setTimeout(hideJieqiPeek, 2000);
  }

  /* ---------- H 支招：联机揭棋（服务端皮卡鱼 + 本机引擎兜底） ---------- */
  let jieqiHintReq = null;      // { fen, timer, epoch }
  let jieqiHintBusyPvp = false;
  let jieqiHintEpoch = 0;

  /* 作废进行中的支招（局面变了 / 新请求 / 离开对局） */
  function jieqiHintCancel() {
    jieqiHintEpoch++;
    if (jieqiHintReq) {
      if (jieqiHintReq.timer) clearTimeout(jieqiHintReq.timer);
      jieqiHintReq = null;
    }
    const el = $('hint-toast');
    if (el && /支招中/.test(el.innerHTML)) el.style.display = 'none';
    jieqiHintBusyPvp = false;
  }

  function jieqiHintFinish(req) {
    if (req && req.timer) clearTimeout(req.timer);
    if (jieqiHintReq === req) jieqiHintReq = null;
    jieqiHintBusyPvp = false;
  }

  let jqPeekCd = 0;   // D 键 1.2 秒防连点（服务端不限速，别刷屏）
  function jieqiPvPPeek() {
    if (G.gameType !== 'jieqi' || G.mode !== 'pvp') return;
    if (!G.net || !G.net.connected) { showHintToast('还没连上服务器', 3000); return; }
    if (G.over) { showHintToast('对局已结束', 3000); return; }
    if (G.st.turn !== G.mySeat) { showHintToast('🤫 轮到你走的时候再看暗子', 3000); return; }
    const now = Date.now();
    if (now < jqPeekCd) return;
    jqPeekCd = now + 1200;
    G.net.jieqiPeek();
  }

  /* 服务端皮卡鱼不可用（不安全局面会快速回 error）→ 本机内置引擎对当前有效棋面出招。
   * 暗子按占位角色参与计算，结果只对本机显示；toast 注明「本机引擎」。 */
  async function jieqiHintFallback(req) {
    if (!req || jieqiHintReq !== req || req.epoch !== jieqiHintEpoch) return;
    jieqiHintFinish(req);
    const fen = req.fen;
    showHintToast('🤖 本机引擎支招中…（暗子按占位角色计算）', 60000);
    jieqiHintBusyPvp = true;
    try {
      const r = await aiWorkerCall(G.st, 5, 1500);
      if (req.epoch !== jieqiHintEpoch) return;   // 期间已走子/开新请求
      if (G.over || G.gameType !== 'jieqi' || G.mode !== 'pvp' || XQ.toFEN(G.st) !== fen) return;
      if (!r || !r.move) { showHintToast('支招失败，再试一次', 3000); return; }
      const mv = (r.move.from << 7) | r.move.to;
      if (!XQJ.legalMovesJ(G.st).includes(mv)) {
        showHintToast('🤫 支招【本机引擎】：引擎建议在揭棋规则下不合法，请另择', 5000);
        return;
      }
      board.showHint(r.move.from, r.move.to);
      $('evalbar').style.display = 'block';
      setEvalBar(r.score, 'cp', G.mySeat);
      showHintToast('🤫 支招【本机引擎】：<b>' + XQJ.moveToChineseJ(G.st, mv) + '</b>' +
        '<span class="sub">暗子按占位角色计算 · ' + hintScoreText(r.score) + ' · 胜率 ' + winRateText(r.score) + '%</span>');
      SFX.S.ask();
    } catch (e) {
      if (req.epoch === jieqiHintEpoch) showHintToast('支招计算出错，请重试', 3000);
    } finally {
      if (req.epoch === jieqiHintEpoch) jieqiHintBusyPvp = false;
    }
  }

  function jieqiPvpHint() {
    if (G.gameType !== 'jieqi' || G.mode !== 'pvp') return;
    if (G.over) { showHintToast('对局已结束', 3000); return; }
    if (!G.net || !G.net.connected) { showHintToast('还没连上服务器', 3000); return; }
    if (G.st.turn !== G.mySeat) { showHintToast('🤫 轮到你走的时候再帮你算', 3000); return; }
    if (jieqiHintBusyPvp) return;
    jieqiHintBusyPvp = true;
    board.clearHint();
    const fen = XQ.toFEN(G.st);
    const req = { fen, timer: null, epoch: jieqiHintEpoch };
    req.timer = setTimeout(() => {
      /* 服务端 1.5 秒思考 + 队列排队，6 秒还没回包就按「响应缺失」走本机兜底 */
      if (jieqiHintReq === req && req.epoch === jieqiHintEpoch) jieqiHintFallback(req);
    }, 6000);
    jieqiHintReq = req;
    showHintToast('🤖 皮卡鱼支招中…（暗子按占位角色计算）', 60000);
    G.net.jieqiHint();
  }

  /* H 支招（人机）：直接把「有效棋面」（暗子按占位角色、明子真实）喂内置引擎。
   * 引擎按标准象棋理解，只作为「合法且可用」的建议，不是揭棋理论最优。 */
  let jieqiHintBusy = false;
  async function jieqiHint() {
    if (G.gameType !== 'jieqi' || G.mode !== 'pve') return;
    if (G.over) { showHintToast('对局已结束', 3000); return; }
    if (G.st.turn !== G.mySeat) { showHintToast('🤫 轮到你走的时候再帮你算', 3000); return; }
    if (jieqiHintBusy) return;
    jieqiHintBusy = true;
    const fen = XQ.toFEN(G.st);
    showHintToast('🤖 按占位角色支招中…', 10000);
    try {
      const r = await aiWorkerCall(G.st, 5, 1500);
      if (!r || !r.move) { showHintToast('支招失败，再试一次', 3000); return; }
      if (G.over || G.gameType !== 'jieqi' || G.mode !== 'pve' || XQ.toFEN(G.st) !== fen) return;
      const mv = (r.move.from << 7) | r.move.to;
      if (!XQJ.legalMovesJ(G.st).includes(mv)) {
        showHintToast('🤫 支招（按占位角色计算）：引擎建议在揭棋规则下不合法，请另择', 5000);
        return;
      }
      board.showHint(r.move.from, r.move.to);
      $('evalbar').style.display = 'block';
      setEvalBar(r.score, 'cp', G.mySeat);
      showHintToast('🤫 支招（按占位角色计算）：<b>' + XQJ.moveToChineseJ(G.st, mv) + '</b>' +
        '<span class="sub">' + hintScoreText(r.score) + ' · 胜率 ' + winRateText(r.score) + '%</span>');
      SFX.S.ask();
    } finally {
      jieqiHintBusy = false;
      const el = $('hint-toast');   // 局面已变/出错：收起「支招中」（结果提示不含此文案，不受影响）
      if (el && /支招中/.test(el.innerHTML)) el.style.display = 'none';
    }
  }

  /* 快捷键：联机 H = 皮卡鱼助理；揭棋人机 H = 本机全知支招、D = 看暗子；
   * 揭棋联机 D = 服务端 peek（仅回本人）、H = 服务端支招 + 本机兜底（输入框里打字不触发） */
  document.addEventListener('keydown', (e) => {
    const jqPve = G.gameType === 'jieqi' && G.mode === 'pve';
    const jqPvp = G.gameType === 'jieqi' && G.mode === 'pvp';
    if (!(G.mode === 'pvp' || jqPve) || G.over) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      if (jqPve) jieqiHint();
      else if (jqPvp) jieqiPvpHint();
      else pvpHint();
    } else if (e.key === 'd' || e.key === 'D') {
      if (jqPve) { e.preventDefault(); showJieqiPeek(); }
      else if (jqPvp) { e.preventDefault(); jieqiPvPPeek(); }
    }
  });

  $('btn-hint').onclick = async () => {
    if (G.mode === 'pvp') { SFX.S.click(); pvpHint(); return; }   // 联机：走皮卡鱼助理（不写聊天）
    if (G.over) { chatSys('对局已结束'); return; }
    if (G.mode === 'offline') {
      // 线下模式：支招自动触发，此按钮用于重算/重看建议
      if (G.st.turn !== G.mySeat) { setOfflineWait(); return; }
      SFX.S.click();
      offlineSuggest();
      return;
    }
    const myTurnNow = (G.mode === 'pvp') ? (G.st.turn === G.mySeat && G.net && G.net.connected) : (G.st.turn === G.mySeat);
    if (!myTurnNow) { chatSys('现在轮到对方走，等轮到你时再支招'); return; }
    const btn = $('btn-hint');
    if (btn.disabled) return;
    SFX.S.click();
    btn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = '💡 思考中…';
    board.clearHint();
    const fen = XQ.toFEN(G.st);
    try {
      // 第一优先：服务器托管的皮卡鱼（NNUE 权重），不可用则回退内置大师档
      let done = false;
      try {
        const resp = await fetch('/api/bestmove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fen, movetime: 1500 }),
        });
        if (resp.ok) {
          const j = await resp.json();
          if (j.legal && j.from != null && !G.over && XQ.toFEN(G.st) === fen) {
            board.showHint(j.from, j.to);
            const notation = j.notation || XQ.moveToChinese(G.st, XQ.encode(j.from, j.to));
            // 顺带点亮胜率条：联机/人机点支招也能看到局势走向
            $('evalbar').style.display = 'block';
            setEvalBar(j.score, j.kind, G.mySeat);
            if (G.mode === 'pve' || G.mode === 'endgame') {
              $('ai-info').textContent = '💡 支招【皮卡鱼】：' + notation + '（' + hintScoreText(j.score) + ' · 胜率 ' + winRateText(j.score) + '% · 深度 ' + j.depth + '）';
            } else {
              chatSys('💡 支招【皮卡鱼】：' + notation + '（' + hintScoreText(j.score) + ' · 胜率 ' + winRateText(j.score) + '%）');
            }
            SFX.S.ask();
            done = true;
          }
        }
      } catch (e) { /* 服务器未开/引擎缺失 → 内置 */ }
      if (done) return;
      if (G.over || XQ.toFEN(G.st) !== fen) return;
      // 回退：内置大师档全力算（禁开局库，4 秒预算，深度上限拉满）
      const r = await aiWorkerCall(G.st, 5, 4000, 20, false);
      if (!r || !r.move) return;
      if (G.over || XQ.toFEN(G.st) !== fen) return;
      board.showHint(r.move.from, r.move.to);
      const notation = XQ.moveToChinese(G.st, (r.move.from << 7) | r.move.to);
      $('evalbar').style.display = 'block';
      setEvalBar(r.score, 'cp', G.mySeat);
      if (G.mode === 'pve' || G.mode === 'endgame') {
        $('ai-info').textContent = '💡 支招【内置】：' + notation + '（' + hintScoreText(r.score) + '，深度 ' + r.depth + '）';
      } else {
        chatSys('💡 支招【内置】：' + notation + '（' + hintScoreText(r.score) + '，箭头 6 秒后消失）');
      }
      SFX.S.ask();
    } catch (e) {
      chatSys('支招计算出错，请重试');
    } finally {
      btn.disabled = false;
      btn.textContent = oldText;
    }
  };

  /* 拆除一局进行中的象棋对局（清理序列与原 btn-back 完全一致）：停沙盘演示、关沙盘弹窗、
   * 回大厅态、清局势条、作废在算 AI/支招、停棋钟、清特效、收残局条。
   * btn-back 与下拉框切换离开象棋（leaveCurrentGame 的 chess 分支）共用 */
  function abandonChessGame() {
    sbStopDemo && sbStopDemo();
    $('dialog-sandbox') && $('dialog-sandbox').classList.remove('show');
    jieqiAbortAI();
    hideJieqiPeek();
    jieqiHintCancel();
    jqPvpMovePending = false;
    G.gameType = 'chess';
    G.jq = null;
    G.pendingGameType = null;
    G.mode = 'lobby';
    G.resumingRoom = false;
    hideEvalBar();
    G.thinkToken++;
    if (G.clockTimer) clearInterval(G.clockTimer);
    FX.clear();
    $('eg-bar').classList.remove('show');
  }

  $('btn-back').onclick = () => {
    SFX.S.click();
    if (document.getElementById('scene-pool').classList.contains('active') && window.PoolUI) {
      PoolUI.leave();
      $('mode-tag').textContent = '大厅';
      updateLobbyNet();
      renderStatsPanel();
      return;
    }
    if (G.mode === 'pvp' && G.net) {
      if (confirm('离开将放弃当前对局，确定？')) { G.net.leave(); G.netRoom = null; }
      else return;
    }
    abandonChessGame();
    showScene('lobby');
    updateLobbyNet();
    renderStatsPanel();   // 回大厅刷新战绩
  };

  /* ---------- 游戏切换下拉框 ----------
   * P-5 根因（Task 14 验收：确认 accept 后场景未切换）：原生 confirm() 在 change 事件内不可靠——
   * browser-use/Playwright 环境对未注册 handler 的原生对话框默认自动 dismiss（confirm 恒 false），
   * 代码走了取消分支（reset select + return）→ 场景不变；键盘逐键 change + 同步原生弹窗同样脆弱。
   * 改页内确认弹窗（DOM 按钮，真实/自动化路径确定性一致），确认后 applySwitch 走
   * leaveCurrentGame（两分支均含 updateLobbyNet/renderStatsPanel 大厅刷新）+ 卡片组/mode-tag 更新 */
  const gameSwitch = document.getElementById('game-switch');
  let pendingSwitch = null;   // 确认弹窗挂起的目标（'pool'|'chess'）
  gameSwitch.addEventListener('change', () => {
    const want = gameSwitch.value;
    if (want === currentSceneGame()) {
      if (pendingSwitch !== null) { pendingSwitch = null; $('dialog-switch').classList.remove('show'); }   // 弹窗挂着又拨回原游戏：视为取消
      return;
    }
    if (isInGame()) {
      pendingSwitch = want;
      $('switch-hint').textContent = '当前对局将丢失，确定切换到「' + (want === 'pool' ? '桌球对战' : '象棋对战') + '」？';
      $('dialog-switch').classList.add('show');
      return;
    }
    applySwitch(want);
  });
  function applySwitch(want) {
    if (isInGame()) leaveCurrentGame();   // 含 pool/chess 两分支的大厅刷新（连接状态+战绩面板）
    if (want === 'pool') {
      document.getElementById('menu-cards-chess').style.display = 'none';
      document.getElementById('menu-cards-pool').style.display = '';
      document.getElementById('mode-tag').textContent = '桌球';
    } else {
      document.getElementById('menu-cards-chess').style.display = '';
      document.getElementById('menu-cards-pool').style.display = 'none';
      document.getElementById('mode-tag').textContent = '大厅';
    }
  }
  $('switch-ok').onclick = () => {
    SFX.S.click();
    $('dialog-switch').classList.remove('show');
    const want = pendingSwitch; pendingSwitch = null;
    applySwitch(want);
  };
  $('switch-cancel').onclick = () => {
    SFX.S.click();
    $('dialog-switch').classList.remove('show');
    pendingSwitch = null;
    gameSwitch.value = currentSceneGame();   // 取消：下拉框回弹当前场景游戏
  };

  function currentSceneGame() {
    if (document.getElementById('scene-pool').classList.contains('active')) return 'pool';
    return 'chess';
  }
  function isInGame() {
    return document.getElementById('scene-game').classList.contains('active') ||
           document.getElementById('scene-pool').classList.contains('active');
  }
  function leaveCurrentGame() {
    if (document.getElementById('scene-pool').classList.contains('active') && window.PoolUI) {
      PoolUI.leave();   // 桌球在局：PoolUI.leave 内含渲染循环/AI 计时器/自由球监听清理
    } else {
      if (G.mode === 'pvp' && G.net && G.net.connected) { G.net.leave(); G.netRoom = null; }   // pvp 在线：拆连接（对齐 btn-back）
      abandonChessGame();   // 象棋在局：走与 btn-back 相同的拆除序列
      showScene('lobby');
    }
    updateLobbyNet();     // 回大厅刷新连接状态（对齐 btn-back）
    renderStatsPanel();   // 回大厅刷新战绩（对齐 btn-back）
  }

  let soundOn = true;   // 音效开关状态（audio.js 未暴露查询，用本地变量记录；原文本匹配法永远判 false 导致切不了静音）
  $('btn-sound').onclick = () => {
    soundOn = !soundOn;
    SFX.on(soundOn);
    $('btn-sound').textContent = soundOn ? '🔊 音效' : '🔇 静音';
  };

  /* ---------- 聊天 ---------- */
  $('chat-send').onclick = sendChat;
  $('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });
  function sendChat() {
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text || G.mode !== 'pvp' || !G.net || !G.net.connected) return;
    G.net.chat(text);
    chatAdd(G.myName || '我', text, G.mySeat);
    input.value = '';
  }

  /* ---------- 大厅 ---------- */
  function updateLobbyNet() {
    const addr = location.host;
    $('lobby-server-addr').textContent = addr;
    const st = $('lobby-net-state');
    if (G.net && G.net.connected) { st.textContent = '已连接'; st.className = 'net-status ok'; }
    else { st.textContent = '未连接（进联机时自动连接）'; st.className = 'net-status'; }
  }

  /* ---------- 大厅战绩面板 ---------- */
  function renderStatsPanel() {
    const name = G.myName || '默认玩家';
    $('stats-name').textContent = '「' + name + '」的战绩';
    const s = Stats.summary(name);
    if (!s) {
      $('stat-pve').textContent = '暂无对局';
      $('stat-pvp').textContent = '暂无对局';
      $('stat-eg').textContent = '未开始';
      $('stat-jieqi').textContent = '暂无对局';
      $('stat-pool').textContent = '暂无对局';
      ['stat-pve-rate', 'stat-pvp-rate', 'stat-eg-rate', 'stat-jieqi-rate', 'stat-pool-rate'].forEach(id => $(id).textContent = '—');
      return;
    }
    $('stat-pve').textContent = s.pve.win + '胜' + s.pve.lose + '负';
    $('stat-pve-rate').textContent = s.pve.total ? s.pve.rate + '% 胜率' : '—';
    $('stat-pvp').textContent = s.pvp.win + '胜' + s.pvp.lose + '负' + (s.pvp.draw ? ' ' + s.pvp.draw + '和' : '');
    $('stat-pvp-rate').textContent = (s.pvp.win + s.pvp.lose) ? s.pvp.rate + '% 胜率' : '—';
    const cleared = s.endgame.cleared.length;
    $('stat-eg').textContent = '通过 ' + cleared + '/10 关';
    $('stat-eg-rate').textContent = s.endgame.total ? s.endgame.rate + '% 成功率' : '—';
    /* 揭棋战绩（人机 / 联机共用一栏） */
    const jqEl = document.getElementById('stat-jieqi');
    if (jqEl && s.jieqi) {
      jqEl.textContent = `${s.jieqi.win}胜${s.jieqi.lose}负` + (s.jieqi.draw ? ` ${s.jieqi.draw}和` : '');
      const rateEl = document.getElementById('stat-jieqi-rate');
      if (rateEl) rateEl.textContent = (s.jieqi.win + s.jieqi.lose) ? `胜率 ${s.jieqi.rate}%` : '—';
    }
    /* 桌球战绩（Task 13） */
    const poolEl = document.getElementById('stat-pool');
    if (poolEl && s && s.pool) {
      poolEl.textContent = `${s.pool.win}胜${s.pool.lose}负`;
      const rateEl = document.getElementById('stat-pool-rate');
      if (rateEl) rateEl.textContent = s.pool.total ? `胜率 ${s.pool.rate}%` : '—';
    }
  }

  /* ---------- 大厅「我的对局」：暂停保存的棋局（7 天内可恢复） ---------- */
  async function renderMyGames() {
    const panel = $('my-games-panel');
    if (!panel) return;
    if (!G.loggedIn || !G.myName) { panel.style.display = 'none'; return; }
    try {
      const resp = await fetch('/api/my-games?name=' + encodeURIComponent(G.myName));
      const j = await resp.json();
      const list = $('my-games-list');
      list.innerHTML = '';
      if (!j.ok || !j.games || !j.games.length) { panel.style.display = 'none'; return; }
      panel.style.display = '';
      for (const g of j.games) {
        const div = document.createElement('div');
        div.className = 'my-game-item';
        const days = Math.max(1, Math.ceil(g.remainMs / 86400000));
        const sd = new Date(g.savedAt || Date.now());
        const pad2 = (n) => String(n).padStart(2, '0');
        const savedLabel = pad2(sd.getMonth() + 1) + '-' + pad2(sd.getDate()) + ' ' + pad2(sd.getHours()) + ':' + pad2(sd.getMinutes());
        div.innerHTML = `
          <span class="mg-vs">${escapeHtml(g.redAvatar)} ${escapeHtml(g.redName)} <b>vs</b> ${escapeHtml(g.blackAvatar)} ${escapeHtml(g.blackName)}</span>
          <span class="mg-meta">${g.gameType === 'jieqi' ? '🎴 揭棋 · ' : ''}房间 ${escapeHtml(g.room)} · 已下 ${g.moveCount} 步 · ${savedLabel} 保存 · 剩 ${days} 天</span>
          <button class="mg-enter">进入</button>`;
        div.querySelector('.mg-enter').onclick = () => resumePausedGame(g);
        list.appendChild(div);
      }
    } catch (e) { panel.style.display = 'none'; }
  }

  /* 进入暂停对局：服务端按存档重建房间并固定红黑座位，双方都到齐后点「继续对局」开下 */
  function resumePausedGame(g) {
    SFX.S.click();
    G.resumingRoom = true;
    startPvp('resume', g.room);   // startPvp 负责连接、场景切换与房间码展示
  }

  /* ---------- 大厅登录 / 注册（输昵称即可，首次自动注册） ---------- */
  function setLoginState(logged, name) {
    G.loggedIn = logged;
    const st = $('login-state');
    st.className = 'login-state' + (logged ? ' logged' : '');
    st.textContent = logged
      ? '✓ 当前用户：' + name + '（联机对战已就绪）'
      : '未登录 — 人机 / 残局 / 沙盘可直接玩；联机对战需先登录';
    renderStatsPanel();
    renderMyGames();
  }
  const DICE_A = ['踏雪', '追风', '凌云', '听雨', '望月', '惊鸿', '断浪', '摘星', '寒江', '孤灯', '逐日', '听涛'];
  const DICE_B = ['小棋王', '大将军', '老棋痴', '少年游', '百胜将', '卧龙生', '金枪手', '神算子'];
  $('btn-dice').onclick = () => {
    SFX.S.click();
    $('login-name').value = DICE_A[(Math.random() * DICE_A.length) | 0] + DICE_B[(Math.random() * DICE_B.length) | 0];
  };
  /* ---------- 用户登录 / 注册 / 退出（昵称唯一 + 可选密码保护） ---------- */
  function openUserDialog() {
    $('user-name').value = $('login-name').value.trim() || G.myName || '';
    $('user-pass').value = '';
    $('user-err').textContent = '';
    $('user-current-hint').textContent = G.loggedIn
      ? '当前用户：' + G.myName
      : '未登录 — 人机 / 残局 / 沙盘可直接玩；联机需先登录';
    $('user-logout').style.display = G.loggedIn ? '' : 'none';
    /* 头像选择：白名单 emoji 单选，当前头像高亮 */
    const AVS = ['😎', '🐯', '🦊', '🐼', '🐸', '🐵', '🦁', '🐰'];
    const pick = $('avatar-pick');
    pick.innerHTML = '';
    AVS.forEach(a => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = a;
      if (a === (G.avatar || '🧑')) b.classList.add('sel');
      b.onclick = () => { pick.querySelectorAll('button').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); };
      pick.appendChild(b);
    });
    $('dialog-user').classList.add('show');
  }
  function userSuccess(j, label) {
    G.myName = j.name;
    G.loggedIn = true;
    G.avatar = j.avatar || '🧑';
    G.myAvatar = G.avatar;
    localStorage.setItem('xq-avatar', G.avatar);
    localStorage.setItem('xq-name', j.name);
    localStorage.setItem('xq-token', j.token);
    setLoginState(true, j.name);
    $('login-name').value = j.name;
    $('dialog-user').classList.remove('show');
    FX.banner(label + '：' + j.name, { hold: 1600 });
    SFX.S.win();
  }
  function bindUserUI() {
    $('btn-login').onclick = () => { SFX.S.click(); openUserDialog(); };
    $('user-cancel').onclick = () => { SFX.S.click(); $('dialog-user').classList.remove('show'); };
    $('user-logout').onclick = () => {
      SFX.S.click();
      ['xq-name', 'xq-token', 'xq-user'].forEach(k => localStorage.removeItem(k));
      G.myName = '';
      G.loggedIn = false;
      setLoginState(false, '');
      $('user-current-hint').textContent = '已退出登录';
      $('user-logout').style.display = 'none';
      FX.banner('已退出登录');
    };
    $('user-login').onclick = async () => {
      const errEl = $('user-err');
      errEl.textContent = '';
      $('user-login').disabled = true;
      try {
        const resp = await fetch('/api/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: $('user-name').value.trim(), password: $('user-pass').value, avatar: (document.querySelector('#avatar-pick .sel') || {}).textContent || '' }),
        });
        const j = await resp.json();
        if (j.ok) { userSuccess(j, '欢迎回来'); return; }
        errEl.textContent = j.error || '登录失败';
      } catch (e) {
        errEl.textContent = '服务器未响应';
      } finally {
        $('user-login').disabled = false;
      }
    };
    $('user-register').onclick = async () => {
      const errEl = $('user-err');
      errEl.textContent = '';
      $('user-register').disabled = true;
      try {
        const resp = await fetch('/api/register', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: $('user-name').value.trim(), password: $('user-pass').value, avatar: (document.querySelector('#avatar-pick .sel') || {}).textContent || '🧑' }),
        });
        const j = await resp.json();
        if (j.ok) { userSuccess(j, '注册成功'); return; }
        errEl.textContent = j.error || '注册失败';
      } catch (e) {
        errEl.textContent = '服务器未响应';
      } finally {
        $('user-register').disabled = false;
      }
    };
    $('user-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('user-login').click(); });
  }
  /* 启动时恢复登录态（本机以前登录过的用户名 + token） */
  (function restoreLogin() {
    const savedName = localStorage.getItem('xq-user') || localStorage.getItem('xq-name');
    const savedToken = localStorage.getItem('xq-token');
    if (savedName && savedToken) {
      G.myName = savedName;
      G.loggedIn = true;
      G.avatar = localStorage.getItem('xq-avatar') || '🧑';
      $('login-name').value = savedName;
      setLoginState(true, savedName);
    }
  })();

  /* ---------- 启动 ---------- */
  bindPveUI();
  bindJieqiUI();
  bindPvpUI();
  bindEndgameUI();
  bindOfflineUI();
  bindUserUI();
  bindSandboxUI();
  $('btn-sandbox').onclick = () => { SFX.S.click(); openSandbox(XQ.toFEN(G.st), null, 0); };   // 全局沙盘入口（所有对战模式）
  fitBoard();

  /* 邀请链接：?room=XXXX 打开页面即自动连服务器并入房 */
  const urlRoomParam = (() => {
    try { return (new URLSearchParams(location.search).get('room') || '').toUpperCase(); } catch (e) { return ''; }
  })();
  if (urlRoomParam && /^[A-Z0-9]{4}$/.test(urlRoomParam)) {
    G.myName = G.myName || localStorage.getItem('xq-name') || ('客人' + ((Math.random() * 900 + 100) | 0));
    try { localStorage.setItem('xq-name', G.myName); } catch (e) {}
    if (!G.net) { G.net = new Net(); bindNetEvents(); }
    G.net.connect();
    /* 连接 open 后，bindNetEvents 内的 onceAuto 会读取 ?room= 并恢复联机场景加入房间 */
  }
  updateLobbyNet();
  renderStatsPanel();
  renderMyGames();
  setPlayerCards();
  redraw();
})(window);

/* image-import.js — 截图识图：外部对局截图（JJ象棋/天天象棋等）→ 棋盘识别
 * 流程：用户在截图上点棋盘 9×10 交叉的四个角（左上→右上→右下→左下）
 *       → 单应变换把棋盘区域透视矫正成俯视 470×520
 *       → 每个交叉点：判有子/空 → 红黑（字色）→ 字形模板匹配定兵种
 *       → 输出可修正的 90 格识别结果，最终转 FEN 载入对局
 * 依赖：浏览器 canvas；不依赖 XQ（自带棋子表）
 */
(function (root) {
  'use strict';

  const CELL = 50, MARGIN = 35, COLS = 9, ROWS = 10;
  const W = MARGIN * 2 + CELL * (COLS - 1);   // 470
  const H = MARGIN * 2 + CELL * (ROWS - 1);   // 520

  const CHAR_RED = { 1: '帅', 2: '仕', 3: '相', 4: '马', 5: '车', 6: '炮', 7: '兵' };
  const CHAR_BLACK = { 1: '将', 2: '士', 3: '象', 4: '马', 5: '车', 6: '炮', 7: '卒' };
  const FENC = { 1: 'K', 2: 'A', 3: 'B', 4: 'N', 5: 'R', 6: 'C', 7: 'P' };
  const NAME = { 1: '帅/将', 2: '仕/士', 3: '相/象', 4: '马', 5: '车', 6: '炮', 7: '兵/卒' };

  /* ---------- 单应变换（4 点 DLT） ---------- */
  function solveHomography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const n = 8;
    for (let i = 0; i < n; i++) {   // 高斯-若尔当消元
      let piv = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
      [A[i], A[piv]] = [A[piv], A[i]]; [b[i], b[piv]] = [b[piv], b[i]];
      if (Math.abs(A[i][i]) < 1e-9) return null;
      for (let r = 0; r < n; r++) {
        if (r === i) continue;
        const f = A[r][i] / A[i][i];
        for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
        b[r] -= f * b[i];
      }
    }
    const h = [];
    for (let i = 0; i < n; i++) h.push(b[i] / A[i][i]);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }
  function applyH(h, x, y) {
    const w = h[6] * x + h[7] * y + h[8];
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  }

  /* ---------- 透视矫正：截图棋盘 → 俯视 W×H 画布 ----------
   * corners 是用户点的【网格交叉点】（棋盘 9×10 的四个角点），
   * 映射目标是矫正图里的网格角 (35,35)/(435,35)/(435,485)/(35,485)，不是画布角 */
  function rectify(imgCanvas, corners) {
    const G = [[MARGIN, MARGIN], [W - 1 - MARGIN, MARGIN], [W - 1 - MARGIN, H - 1 - MARGIN], [MARGIN, H - 1 - MARGIN]];
    const h = solveHomography(G, corners);
    if (!h) return null;
    const sctx = imgCanvas.getContext('2d');
    const sd = sctx.getImageData(0, 0, imgCanvas.width, imgCanvas.height).data;
    const sw = imgCanvas.width, sh = imgCanvas.height;
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const octx = out.getContext('2d');
    const od = octx.createImageData(W, H);
    const d = od.data;
    for (let v = 0; v < H; v++) {
      for (let u = 0; u < W; u++) {
        const [x, y] = applyH(h, u, v);
        const x0 = Math.floor(x), y0 = Math.floor(y);
        const fx = x - x0, fy = y - y0;
        let r = 20, g = 20, b = 20;
        if (x0 >= 0 && y0 >= 0 && x0 + 1 < sw && y0 + 1 < sh) {
          const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
          r = sd[i00] * (1 - fx) * (1 - fy) + sd[i10] * fx * (1 - fy) + sd[i01] * (1 - fx) * fy + sd[i11] * fx * fy;
          g = sd[i00 + 1] * (1 - fx) * (1 - fy) + sd[i10 + 1] * fx * (1 - fy) + sd[i01 + 1] * (1 - fx) * fy + sd[i11 + 1] * fx * fy;
          b = sd[i00 + 2] * (1 - fx) * (1 - fy) + sd[i10 + 2] * fx * (1 - fy) + sd[i01 + 2] * (1 - fx) * fy + sd[i11 + 2] * fx * fy;
        }
        const o = (v * W + u) * 4;
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    octx.putImageData(od, 0, 0);
    return out;
  }

  /* ---------- 像素工具 ---------- */
  function patchStats(d, w, h, cx, cy, r) {
    let rr = 0, g = 0, b = 0, n = 0, min = 999, max = 0;
    for (let y = cy - r; y <= cy + r; y += 2) {
      for (let x = cx - r; x <= cx + r; x += 2) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        rr += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum < min) min = lum;
        if (lum > max) max = lum;
      }
    }
    if (!n) return { r: 0, g: 0, b: 0, lum: 0, min: 0, max: 0 };
    return { r: rr / n, g: g / n, b: b / n, lum: 0.299 * rr / n + 0.587 * g / n + 0.114 * b / n, min, max };
  }

  /* ---------- 字形模板：本地 KaiTi 渲染（多尺度 × 多角度，带圆盘边，贴近目标成像） ---------- */
  const TEMPLATE_CHARS = {
    red: ['帅', '帥', '仕', '相', '俥', '傌', '马', '馬', '車', '车', '炮', '兵'],
    black: ['将', '將', '士', '象', '車', '车', '馬', '马', '砲', '炮', '卒'],
  };
  const ANGLES = [0, -8, 8];
  const SCALES = [0.78, 0.88, 1.0, 1.12, 1.25];
  let TPL = null;
  function buildTemplates() {
    if (TPL) return;
    TPL = { red: [], black: [] };
    for (const side of ['red', 'black']) {
      for (const ch of TEMPLATE_CHARS[side]) {
        for (const a of ANGLES) {
          for (const sc of SCALES) {
            const cv = document.createElement('canvas');
            cv.width = 46; cv.height = 46;
            const c2 = cv.getContext('2d');
            /* 白底黑字：保留抗锯齿灰度作为连续墨迹强度 */
            c2.fillStyle = '#fff';
            c2.fillRect(0, 0, 46, 46);
            c2.translate(23, 23);
            c2.rotate(a * Math.PI / 180);
            c2.font = 'bold ' + Math.round(30 * sc) + 'px KaiTi, 楷体, STKaiti, serif';
            c2.textAlign = 'center'; c2.textBaseline = 'middle';
            c2.fillStyle = '#000';
            c2.fillText(ch, 0, 2);
            const g = c2.getImageData(0, 0, 46, 46).data;
            const ink = new Float32Array(46 * 46);
            for (let k = 0; k < CORE.length; k++) {
              const idx = CORE[k];
              ink[idx] = (255 - g[idx * 4]) / 255;   // 灰度 → 墨强度
            }
            TPL[side].push({ ch, ink });
          }
        }
      }
    }
  }
  /* 目标墨迹强度图（连续值 0..1）：深字按亮度、红字按红度，软边缘对矫正模糊鲁棒 */
  const CORE = [];   // 字芯圆内的像素索引（r ≤ 17），预计算
  for (let y = 0; y < 46; y++) for (let x = 0; x < 46; x++) {
    const dx = x - 23, dy = y - 23;
    if (dx * dx + dy * dy <= 17 * 17) CORE.push(y * 46 + x);
  }
  function targetInk(d, w, h, cx, cy) {
    const S = 46, m = new Float32Array(S * S);
    /* 先采样核心区亮度，按本格分位数自适应归一化：
       JJ 等强光/模糊盘的笔画浓度差异很大，绝对阈值会全灭。
       bg = 90 分位（盘面），lo = 8 分位（笔画最深处），ink = (bg - lum)/(bg - lo) */
    const lums = [];
    for (let k = 0; k < CORE.length; k++) {
      const idx = CORE[k];
      const x = idx % S, y = (idx / S) | 0;
      const px = cx - 23 + x, py = cy - 23 + y;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const i = (py * w + px) * 4;
      lums.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    }
    if (lums.length < CORE.length * 0.5) return m;
    lums.sort((a, b) => a - b);
    const bg = lums[(lums.length * 0.9) | 0];
    const lo = lums[(lums.length * 0.08) | 0];
    const range = bg - lo;
    if (range < 22) return m;   // 无字（纯盘面）
    for (let k = 0; k < CORE.length; k++) {
      const idx = CORE[k];
      const x = idx % S, y = (idx / S) | 0;
      const px = cx - 23 + x, py = cy - 23 + y;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const i = (py * w + px) * 4;
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      m[idx] = Math.max(0, Math.min(1, (bg - lum) / range));
    }
    return m;
  }
  /* 归一化互相关（零均值）：对亮度偏移与模糊都不敏感 */
  function nccScore(a, b) {
    let sa = 0, sb = 0;
    for (let k = 0; k < CORE.length; k++) { sa += a[CORE[k]]; sb += b[CORE[k]]; }
    const ma = sa / CORE.length, mb = sb / CORE.length;
    let num = 0, da = 0, db = 0;
    for (let k = 0; k < CORE.length; k++) {
      const ia = a[CORE[k]] - ma, ib = b[CORE[k]] - mb;
      num += ia * ib; da += ia * ia; db += ib * ib;
    }
    if (da < 1e-6 || db < 1e-6) return 0;
    return num / Math.sqrt(da * db);
  }
  /* 字形匹配时的目标采样偏移（±2px 对齐容差） */
  const SHIFT_OFFSETS = [[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2]];

  /* ---------- 主识别：矫正图 → 90 格结果 ---------- */
  function detect(rectCanvas) {
    buildTemplates();
    const w = rectCanvas.width, h = rectCanvas.height;
    const d = rectCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    const cells = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const cx = MARGIN + c * CELL, cy = MARGIN + r * CELL;
        /* 背景参考：上下左右相邻交叉点中点（棋盘空处） */
        const bgs = [];
        for (const [dx, dy] of [[CELL / 2, 0], [-CELL / 2, 0], [0, CELL / 2], [0, -CELL / 2]]) {
          const bx = cx + dx, by = cy + dy;
          if (bx < 6 || by < 6 || bx > w - 7 || by > h - 7) continue;
          const s = patchStats(d, w, h, bx, by, 7);
          bgs.push(s);
        }
        bgs.sort((a, b) => a.lum - b.lum);
        const bg = bgs.length ? bgs[(bgs.length / 2) | 0] : { lum: 130 };
        const cen = patchStats(d, w, h, cx, cy, 15);
        /* 有子判定：中心亮于周围棋盘（米色子 vs 灰绿盘）；JJ 强光 3D 盘对比度低至 8-20，阈值放宽 + 暗边圈辅助。
           暗圈信号必须配合「中心确实更亮」，否则空交叉点上的网格线会被当成边圈 */
        const ring = patchStats(d, w, h, cx, cy, 19);
        const disc = (cen.lum - bg.lum > 7 && cen.max - bg.lum > 15) ||
                     (cen.lum > bg.lum + 2 && ring.min < cen.lum - 25);
        const cell = { p: 0, disc, side: null, char: '', score: 0 };
        if (disc) {
          /* 字色：中心红墨 / 深墨计数 */
          let redCnt = 0, darkCnt = 0;
          for (let y = cy - 11; y <= cy + 11; y += 1) {
            for (let x = cx - 11; x <= cx + 11; x += 1) {
              if (x < 0 || y < 0 || x >= w || y >= h) continue;
              const i = (y * w + x) * 4;
              const rr = d[i], gg = d[i + 1], bb = d[i + 2];
              if (rr > 110 && rr - gg > 45 && rr - bb > 45) redCnt++;
              else if (0.299 * rr + 0.587 * gg + 0.114 * bb < 105) darkCnt++;
            }
          }
          cell.side = redCnt >= 14 ? 'red' : (darkCnt >= 18 ? 'black' : (redCnt > darkCnt ? 'red' : 'black'));
          /* 字形匹配：NCC，目标在 ±2px 采样偏移下取最优（对齐容差） */
          const tms = SHIFT_OFFSETS.map(([dx, dy]) => targetInk(d, w, h, cx + dx, cy + dy));
          let best = { ch: '', score: 0 };
          for (const t of TPL[cell.side]) {
            let s = 0;
            for (const tv of tms) {
              const v = nccScore(tv, t.ink);
              if (v > s) s = v;
            }
            if (s > best.score) best = { ch: t.ch, score: s };
          }
          cell.char = best.ch; cell.score = best.score;
          const code = CHAR2CODE[best.ch] || 0;
          if (best.score >= 0.5 && code) {
            cell.p = cell.side === 'red' ? code : -code;
          } else {
            cell.p = NaN;   // 有子但没认出 → 预览标 ？ 待手改
          }
        }
        cells.push(cell);
      }
    }
    return { cells, canvas: annotate(rectCanvas, cells) };
  }
  const CHAR2CODE = { 帅: 1, 帥: 1, 将: 1, 將: 1, 仕: 2, 士: 2, 相: 3, 象: 3, 傌: 4, 马: 4, 馬: 4, 俥: 5, 车: 5, 車: 5, 炮: 6, 砲: 6, 兵: 7, 卒: 7 };

  /* ---------- 矫正图标注（画识别结果，供预览） ---------- */
  function annotate(rectCanvas, cells) {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c2 = cv.getContext('2d');
    c2.drawImage(rectCanvas, 0, 0);
    /* 网格淡线 */
    c2.strokeStyle = 'rgba(0,0,0,.18)';
    c2.lineWidth = 1;
    for (let c = 0; c < COLS; c++) { c2.beginPath(); c2.moveTo(MARGIN + c * CELL, MARGIN); c2.lineTo(MARGIN + c * CELL, H - MARGIN); c2.stroke(); }
    for (let r = 0; r < ROWS; r++) { c2.beginPath(); c2.moveTo(MARGIN, MARGIN + r * CELL); c2.lineTo(W - MARGIN, MARGIN + r * CELL); c2.stroke(); }
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const cell = cells[r * COLS + c];
        const x = MARGIN + c * CELL, y = MARGIN + r * CELL;
        if (cell.p || (cell.disc && isNaN(cell.p))) {
          const unknown = isNaN(cell.p);
          c2.beginPath();
          c2.arc(x, y, 21, 0, Math.PI * 2);
          c2.fillStyle = 'rgba(245,233,200,.92)';
          c2.fill();
          c2.lineWidth = 2.5;
          c2.strokeStyle = unknown ? '#e0862a' : (cell.side === 'red' ? '#c0271d' : '#222');
          if (unknown) c2.setLineDash([4, 3]);
          c2.stroke();
          c2.setLineDash([]);
          c2.font = 'bold 24px KaiTi, 楷体, serif';
          c2.textAlign = 'center'; c2.textBaseline = 'middle';
          c2.fillStyle = unknown ? '#b35c00' : (cell.side === 'red' ? '#c0271d' : '#222');
          c2.fillText(unknown ? '?' : (cell.side === 'red' ? CHAR_RED[Math.abs(cell.p)] : CHAR_BLACK[Math.abs(cell.p)]), x, y + 1);
        }
      }
    }
    return cv;
  }

  /* ---------- 90 格结果 → FEN（redPos：红方在截图里的方位） ----------
   * cells 索引 [j*9+i]：i 沿 9 列、j 沿 10 行。点角顺序=屏幕阅读序；
   * 横置盘（如 JJ 3D 视角）先点「宽高对调」再识别，映射才对齐。 */
  function toFEN(cells, redPos, turn) {
    const map = {
      bottom: (r, c) => [r, c],
      top: (r, c) => [9 - r, 8 - c],
      left: (r, c) => [9 - r, c],      // 红在左（配宽高对调）：行沿纵向反转，列沿横向
      right: (r, c) => [r, 8 - c],     // 红在右（配宽高对调）
    }[redPos] || ((r, c) => [r, c]);
    let s = '';
    for (let br = 0; br < ROWS; br++) {
      let empty = 0;
      for (let bc = 0; bc < COLS; bc++) {
        const [j, i] = map(br, bc);
        const p = cells[j * COLS + i].p;
        if (!p || isNaN(p)) { empty++; continue; }
        if (empty) { s += empty; empty = 0; }
        s += p > 0 ? FENC[p] : FENC[-p].toLowerCase();
      }
      if (empty) s += empty;
      if (br < ROWS - 1) s += '/';
    }
    return s + ' ' + (turn === 1 ? 'w' : 'b');
  }

  /* ---------- 自动找角：Hough 检测棋盘网格线族 → 最外侧四线求交 ----------
   * 思路：棋盘网格线 = 低饱和面上的细暗线（ JJ/天天等 App 的盘面都是灰阶线）。
   * 1) 行棋面像素：低饱和 + 中亮度（排除暖色地板/红毯/米色棋子）
   * 2) 线素：亮度明显低于局部均值
   * 3) Hough 投票 → 找两条互相近似垂直的线族 → 各取最外侧一条 → 交点即四角
   */
  function autoCorners(imgCanvas) {
    const w = imgCanvas.width, h = imgCanvas.height;
    const d = imgCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    /* 局部均值（盒子模糊）用于线素判定 */
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    const B = 8;
    const blur = new Float32Array(w * h);
    const sat = (i) => {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      return Math.max(r, g, b) - Math.min(r, g, b);
    };
    /* 积分图加速盒模糊 */
    const ii = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += lum[y * w + x];
        ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + rowSum;
      }
    }
    const boxMean = (x, y) => {
      const x0 = Math.max(0, x - B), y0 = Math.max(0, y - B), x1 = Math.min(w, x + B + 1), y1 = Math.min(h, y + B + 1);
      const s = ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
      return s / ((x1 - x0) * (y1 - y0));
    };
    /* Hough 累积 */
    const nTheta = 180;
    const rhoMax = Math.ceil(Math.sqrt(w * w + h * h)) + 2;
    const acc = new Float32Array(nTheta * rhoMax * 2);   // ρ 带符号：[-rhoMax, rhoMax)
    const rhoIdx = (r) => r + rhoMax;
    const pts = [];
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        if (lum[i] < 95 || lum[i] > 228) continue;
        const s = sat(i);
        if (s > 42) continue;                     // 排除暖色地板/棋子/装饰
        if (lum[i] > boxMean(x, y) - 13) continue; // 非细暗线
        pts.push([x, y]);
      }
    }
    if (pts.length < 400) return null;
    for (const [x, y] of pts) {
      for (let t = 0; t < nTheta; t++) {
        const th = t * Math.PI / nTheta;
        const r = Math.round(x * Math.cos(th) + y * Math.sin(th));
        acc[t * rhoMax * 2 + rhoIdx(r)]++;
      }
    }
    /* 找主方向 θ*（票数最高的角度），其近似垂直方向 θ*+90 为第二族 */
    const thetaScore = new Float32Array(nTheta);
    for (let t = 0; t < nTheta; t++) for (let r = 0; r < rhoMax * 2; r++) thetaScore[t] += acc[t * rhoMax * 2 + r];
    let t1 = 0;
    for (let t = 1; t < nTheta; t++) if (thetaScore[t] > thetaScore[t1]) t1 = t;
    const t2 = (t1 + nTheta / 2) % nTheta;   // 垂直族角度（注意 θ 与 θ+90 是同一线族的法向旋转——线族本身垂直方向为 t1±90）
    /* 在一个方向族里取峰：对给定 θ 带（±10°），按 ρ 聚合 */
    function familyLines(tCenter) {
      const peaks = [];
      for (let dt = -10; dt <= 10; dt++) {
        const t = ((tCenter + dt) % nTheta + nTheta) % nTheta;
        const th = t * Math.PI / nTheta;
        for (let r = -rhoMax + 1; r < rhoMax; r++) {
          const v = acc[t * rhoMax * 2 + rhoIdx(r)];
          if (v < 60) continue;
          peaks.push({ th, r, v });
        }
      }
      /* 非极大值抑制：按 (th,r) 邻域去重，保留票高者 */
      peaks.sort((a, b) => b.v - a.v);
      const lines = [];
      for (const p of peaks) {
        let dup = false;
        for (const q of lines) {
          let dth = Math.abs(p.th - q.th);
          if (dth > Math.PI / 2) dth = Math.PI - dth;
          if (dth < 3 * Math.PI / 180 && Math.abs(p.r - q.r) < 14) { dup = true; break; }
        }
        if (!dup) lines.push(p);
        if (lines.length >= 14) break;
      }
      lines.sort((a, b) => a.r - b.r);
      return lines;
    }
    /* 线族方向：法向角 t1 的线族 + 与其垂直的线族（法向角 t1+90°） */
    const fam1 = familyLines(t1);
    const fam2 = familyLines((t1 + 90) % nTheta);
    if (fam1.length < 2 || fam2.length < 2) return null;
    function intersect(l1, l2) {
      const ct1 = Math.cos(l1.th), st1 = Math.sin(l1.th);
      const ct2 = Math.cos(l2.th), st2 = Math.sin(l2.th);
      const det = ct1 * st2 - st1 * ct2;
      if (Math.abs(det) < 1e-9) return null;
      const x = (l1.r * st2 - st1 * l2.r) / det;
      const y = (ct1 * l2.r - l1.r * ct2) / det;
      return [x, y];
    }
    /* 族内取"网格边界线"：族线应近似等距分布，取 min/max ρ 两侧；
       但远处可能混入噪声线——取与中位线间距最近的极值侧 */
    function borderPair(lines) {
      if (lines.length === 2) return [lines[0], lines[lines.length - 1]];
      const mid = lines[(lines.length / 2) | 0].r;
      const inlier = lines.filter(l => Math.abs(l.r - mid) < 520);
      return [inlier[0], inlier[inlier.length - 1]];
    }
    const [a1, a2] = borderPair(fam1);
    const [b1, b2] = borderPair(fam2);
    const quad = [];
    for (const L of [a1, a2]) for (const M of [b1, b2]) {
      const p = intersect(L, M);
      if (!p || p[0] < -50 || p[1] < -50 || p[0] > w + 50 || p[1] > h + 50) return null;
      quad.push([Math.round(p[0]), Math.round(p[1])]);
    }
    /* quad 已按环序：(a1,b1) → (a1,b2) → (a2,b2) → (a2,b1) */
    return { corners: quad, debug: { t1: t1 * 180 / nTheta, fam1: fam1.length, fam2: fam2.length, pts: pts.length } };
  }

  /* 调试：返回某格对每个模板的 NCC 得分（诊断误识别用） */
  function debugScores(rectCanvas, idx) {
    buildTemplates();
    const w = rectCanvas.width, h = rectCanvas.height;
    const d = rectCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    const r = (idx / COLS) | 0, c = idx % COLS;
    const cx = MARGIN + c * CELL, cy = MARGIN + r * CELL;
    const cen = patchStats(d, w, h, cx, cy, 15);
    const tm = targetInk(d, w, h, cx, cy);
    const out = { center: [cx, cy], cen: cen, red: [], black: [] };
    for (const side of ['red', 'black']) {
      const bestByChar = {};
      for (const t of TPL[side]) {
        const s = nccScore(tm, t.ink);
        if (!bestByChar[t.ch] || s > bestByChar[t.ch]) bestByChar[t.ch] = s;
      }
      out[side] = Object.entries(bestByChar).sort((a, b) => b[1] - a[1]);
    }
    return out;
  }

  /* ---------- 棋子圆盘检测 → 网格最小二乘拟合（把粗标定的四角吸附到真实网格） ---------- */
  function detectDiscs(imgCanvas) {
    const w = imgCanvas.width, h = imgCanvas.height;
    const d = imgCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      const v = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (v > 175 && sat < 75 && r - b > 0 && r - b < 80) mask[i] = 1;
    }
    /* 连通域（BFS） */
    const seen = new Uint8Array(w * h);
    const discs = [];
    const quads = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y0 = 0; y0 < h; y0 += 2) {
      for (let x0 = 0; x0 < w; x0 += 2) {
        if (!mask[y0 * w + x0] || seen[y0 * w + x0]) continue;
        let area = 0, sx = 0, sy = 0, minX = x0, maxX = x0, minY = y0, maxY = y0;
        const stack = [[x0, y0]];
        seen[y0 * w + x0] = 1;
        while (stack.length) {
          const [x, y] = stack.pop();
          area++; sx += x; sy += y;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          for (const [dx, dy] of quads) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[ny * w + nx] || !mask[ny * w + nx]) continue;
            seen[ny * w + nx] = 1;
            stack.push([nx, ny]);
          }
        }
        /* 字符在亮色掩码上是洞 → 填充率天然低于实心圆，放宽到 0.3；JJ 小子面积 ~170-300 */
        if (area < 140 || area > 6000) continue;
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        if (bw < 9 || bh < 9 || bw > 110 || bh > 110) continue;
        const ratio = bw / bh;
        if (ratio < 0.5 || ratio > 2.0) continue;
        if (area / (bw * bh) < 0.3) continue;   // 圆形填充率
        discs.push([sx / area, sy / area, area]);
      }
    }
    return discs;
  }

  /* N 点 DLT 最小二乘单应（法方程 8×8） */
  function solveHomographyN(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < src.length; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const n = 8;
    for (let i = 0; i < n; i++) {   // 高斯-若尔当
      let piv = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
      if (Math.abs(A[piv][i]) < 1e-9) return null;
      [A[i], A[piv]] = [A[piv], A[i]]; [b[i], b[piv]] = [b[piv], b[i]];
      for (let r = 0; r < n; r++) {
        if (r === i) continue;
        const f = A[r][i] / A[i][i];
        for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
        b[r] -= f * b[i];
      }
    }
    const hh = [];
    for (let i = 0; i < n; i++) hh.push(b[i] / A[i][i]);
    return [hh[0], hh[1], hh[2], hh[3], hh[4], hh[5], hh[6], hh[7], 1];
  }
  function applyH(h, x, y) {
    const w = h[6] * x + h[7] * y + h[8];
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  }
  function invertH(h) {
    const [a, b, c, d, e, f, g, p, q] = h;
    const det = a * (e * q - f * p) - b * (d * q - f * g) + c * (d * p - e * g);
    if (Math.abs(det) < 1e-12) return null;
    return [
      (e * q - f * p) / det, (c * p - b * q) / det, (b * f - c * e) / det,
      (f * g - d * q) / det, (a * q - c * g) / det, (c * d - a * f) / det,
      (d * p - e * g) / det, (b * g - a * p) / det, (a * e - b * d) / det,
    ];
  }

  /* 网格拟合主入口：粗四角 + 截图 → 精四角。
   * 迭代：当前 H 下给每个圆盘找最近网格点（≤28px），N 点重解单应，3~6 轮收敛 */
  function refineCorners(imgCanvas, corners) {
    const discs = detectDiscs(imgCanvas);
    if (discs.length < 6) return null;
    const pts = discs.map(d => [d[0], d[1]]);
    let cur = corners.slice();
    let h = solveHomographyN([[MARGIN, MARGIN], [W - 1 - MARGIN, MARGIN], [W - 1 - MARGIN, H - 1 - MARGIN], [MARGIN, H - 1 - MARGIN]], cur);
    if (!h) return null;
    const hi = invertH(h);
    if (!hi) return null;
    const G = [[MARGIN, MARGIN], [W - 1 - MARGIN, MARGIN], [W - 1 - MARGIN, H - 1 - MARGIN], [MARGIN, H - 1 - MARGIN]];
    for (let iter = 0; iter < 6; iter++) {
      const src = [], dst = [];
      for (const [px, py] of pts) {
        const [u, v] = applyH(hi, px, py);   // 图像 → 矫正空间
        const ci = Math.round((u - MARGIN) / CELL), cj = Math.round((v - MARGIN) / CELL);
        if (ci < 0 || ci > 8 || cj < 0 || cj > 9) continue;
        const du = u - (MARGIN + ci * CELL), dv = v - (MARGIN + cj * CELL);
        if (du * du + dv * dv > 28 * 28) continue;   // 离任何交叉点太远 → 不是盘面棋子
        src.push([MARGIN + ci * CELL, MARGIN + cj * CELL]);
        dst.push([px, py]);
      }
      if (src.length < 6) break;
      const h2 = solveHomographyN(src, dst);
      if (!h2) break;
      h = h2;
      cur = G.map(([u, v]) => { const [x, y] = applyH(h, u, v); return [Math.round(x), Math.round(y)]; });
      var hi2 = invertH(h);
      if (!hi2) break;
      hi = hi2;
    }
    return { corners: cur, discs: discs.length };
  }

  root.IMGIMP = { W, H, CELL, MARGIN, rectify, detect, annotate, autoCorners, refineCorners, toFEN, debugScores, NAME, CHAR_RED, CHAR_BLACK };
})(window);

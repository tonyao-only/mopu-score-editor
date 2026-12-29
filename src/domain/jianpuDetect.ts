/**
 * 简谱版面分析（纯函数，Worker 中运行）。
 *
 * 算法（已在真实简谱照片上验证，见 IB-20261229-002/004/005/006）：
 *   1. 全图灰度 + Otsu 二值化（自动适应深色背景/负片）
 *   2. 垂直投影栏分割：支持双栏/多栏谱面（栏间隙 = 宽度 ≥3% 页宽的
 *      连续空白带）；逐栏独立分行分析
 *   3. 水平投影分行（谱行、歌词行、标题行各自成带）
 *   4. 行内先剔除「连线行」（时值下划线/连音弧），再用列投影切分符号框；
 *      细带（<8px）区分下划线带（拒收+屏障）与小点带（照常切分后归并）
 *   5. 小点（八度点/附点）并入最近数字；按宽高特征分为数字/小点/
 *      小节线/延时线四类——锚点只生成在数字正下方
 *   5b. 数字符号做结构化 OCR（jianpuOcr），自动填写音符标签（1-7、0）
 *   6. 小点行归并（后处理）：小点独立成带时并回相邻行最近符号，
 *      以拒收的下划线带为方向屏障（避免高音点并错到上一行）
 *
 * 定位：启发式「提案」——识别结果仅为候选锚点，允许识别不全，
 * 由用户勾选接受、手动补插与编辑。
 */

import { ocrDigitAt } from './jianpuOcr';

/** 符号类型：digit=音符数字；dot=八度点/附点；bar=小节线；dash=延时线「-」 */
export type TokenKind = 'digit' | 'dot' | 'bar' | 'dash';

export interface DetectToken {
  /** 归一化 0..1 符号外接框（相对整页，已并入其低音点/附点） */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 符号类型——锚点只生成在 digit 上 */
  kind: TokenKind;
  /** OCR 结构分类结果（digit 符号：1-7 或 0；无法判定为 undefined） */
  label?: string;
}

/** 行类型：note=谱行；meta=调号/拍号/速度等独立内容块；text=歌词/标题等文本行 */
export type DetectLineKind = 'note' | 'meta' | 'text';

export interface DetectResultLine {
  index: number;
  tokens: DetectToken[];
  /** 行底（归一化） */
  bottom: number;
  /** 启发式：疑似谱行，用于默认勾选 */
  likelyNote: boolean;
  /** 行内容类型（接受勾选时决定生成音符锚点还是独立内容条目） */
  kind: DetectLineKind;
}

function otsu(hist: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > bestVar) {
      bestVar = v;
      best = t;
    }
  }
  return best;
}

/** 垂直投影栏分割：返回内容区域。多栏返回各栏，失败返回整页。 */
function splitColumns(
  bin: Uint8Array,
  w: number,
  h: number,
): { xs: number; xe: number }[] {
  const rowCount = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let x = 0; x < w; x++) if (bin[base + x]) rowCount[x]++;
  }
  const gutterThr = Math.max(2, Math.round(h * 0.03));
  // 关键：栏间隙必须是「足够宽」的连续空白带——音符之间的列间隙同样
  // 接近全空白但宽度很小（<3% 页宽），不能据此分栏
  const minGutter = Math.max(20, Math.round(w * 0.03));
  const minRegion = Math.round(w * 0.12);

  const cuts: { xs: number; xe: number }[] = [];
  let x = 0;
  while (x < w) {
    if (rowCount[x] <= gutterThr) {
      const gs = x;
      while (x < w && rowCount[x] <= gutterThr) x++;
      const ge = x - 1;
      if (ge - gs + 1 >= minGutter) cuts.push({ xs: gs, xe: ge });
    } else {
      x++;
    }
  }
  if (cuts.length < 2) return [{ xs: 0, xe: w - 1 }];

  const regions: { xs: number; xe: number }[] = [];
  let prevEnd = -1;
  for (const c of cuts) {
    if (c.xs - prevEnd - 1 >= minRegion) regions.push({ xs: prevEnd + 1, xe: c.xs - 1 });
    prevEnd = c.xe;
  }
  if (w - 1 - prevEnd >= minRegion) regions.push({ xs: prevEnd + 1, xe: w - 1 });

  const valid = regions.filter((r) => {
    let ink = 0;
    for (let y = 0; y < h && ink <= 64; y++) {
      const base = y * w;
      for (let xx = r.xs; xx <= r.xe; xx++) {
        if (bin[base + xx]) ink++;
      }
    }
    return ink > 64;
  });
  if (valid.length < 2 || valid.length > 4) return [{ xs: 0, xe: w - 1 }];
  return valid;
}

/** 被拒的行带（下划线带等）：用于小点归并的方向屏障与谱行判定 */
interface RejectedRun {
  ys: number;
  ye: number;
  /** 含长横墨（下划线/连线） */
  hasLong: boolean;
}

/** 单带处理：列投影切分、小点归并、符号分类、OCR、行分类。无有效符号返回 false。 */
function emitBand(
  bin: Uint8Array,
  w: number,
  h: number,
  xs: number,
  xe: number,
  glyphRows: number[],
  bandYs: number,
  bandYe: number,
  hasLine: boolean,
  allowMeta: boolean,
  results: DetectResultLine[],
  rejected: RejectedRun[],
): boolean {
  const rw = xe - xs + 1;
  if (!glyphRows.length) return false;

  // 列投影（剔除连线行后）
  const colDensity = new Int32Array(rw);
  for (const yy of glyphRows) {
    const base = yy * w;
    for (let x = xs; x <= xe; x++) if (bin[base + x]) colDensity[x - xs]++;
  }

  // 切分 token
  interface Token { x0: number; y0: number; x1: number; y1: number }
  const tokens: Token[] = [];
  {
    let x = 0;
    while (x < rw) {
      if (colDensity[x] > 0) {
        const cxs = x;
        while (x < rw && colDensity[x] > 0) x++;
        const cxe = x - 1;
        let ty0 = -1;
        let ty1 = -1;
        for (const yy of glyphRows) {
          const base = yy * w;
          for (let xx = xs + cxs; xx <= xs + cxe; xx++) {
            if (bin[base + xx]) {
              if (ty0 === -1) ty0 = yy;
              ty1 = yy;
            }
          }
        }
        if (cxe - cxs + 1 >= 3 && ty0 !== -1) {
          tokens.push({ x0: xs + cxs, y0: ty0, x1: xs + cxe, y1: ty1 });
        }
      } else {
        x++;
      }
    }
  }
  if (!tokens.length) return false;

  // 小点并入最近音符
  const widths = tokens.map((t) => t.x1 - t.x0 + 1).sort((a, b) => a - b);
  const medW = widths[widths.length >> 1];
  const smalls = tokens.filter((t) => t.x1 - t.x0 + 1 < medW * 0.3);
  const mains = tokens.filter((t) => t.x1 - t.x0 + 1 >= medW * 0.3);
  const bh = bandYe - bandYs + 1;
  for (const s of smalls) {
    const scx = (s.x0 + s.x1) / 2;
    let best: Token | null = null;
    let bestDist = Infinity;
    for (const m of mains) {
      const d = Math.abs((m.x0 + m.x1) / 2 - scx);
      if (d < bestDist) {
        bestDist = d;
        best = m;
      }
    }
    if (best && bestDist <= bh * 0.8) {
      best.x0 = Math.min(best.x0, s.x0);
      best.y0 = Math.min(best.y0, s.y0);
      best.x1 = Math.max(best.x1, s.x1);
      best.y1 = Math.max(best.y1, s.y1);
    } else {
      mains.push(s);
    }
  }
  if (!mains.length) return false;
  mains.sort((a, b) => a.x0 - b.x0);

  // 符号分类：数字 / 小点 / 小节线 / 延时线（宽度、高度与行内中位数对比）
  const heights = mains.map((t) => t.y1 - t.y0 + 1).sort((a, b) => a - b);
  const medH = heights[heights.length >> 1];
  const kinds: TokenKind[] = mains.map((m) => {
    const wd = m.x1 - m.x0 + 1;
    const ht = m.y1 - m.y0 + 1;
    if (wd < medW * 0.45 && ht < medH * 0.5) return 'dot';
    if (wd <= medW * 0.3 && ht >= medH * 0.85) return 'bar';
    if (ht < medH * 0.5 && wd >= medW * 0.7) return 'dash';
    return 'digit';
  });

  // 数字符号结构化 OCR：剥离高低音点后分类，自动填音符标签
  const labels: string[] = mains.map((m, i) =>
    kinds[i] === 'digit' ? ocrDigitAt(bin, w, m.x0, m.y0, m.x1, m.y1) : '',
  );

  let bottom = 0;
  const aspects: number[] = [];
  for (const m of mains) {
    if (m.y1 > bottom) bottom = m.y1;
    aspects.push((m.x1 - m.x0 + 1) / (m.y1 - m.y0 + 1));
  }
  aspects.sort((a, b) => a - b);
  const medianAspect = aspects[aspects.length >> 1];
  const digitCount = kinds.filter((k) => k === 'digit').length;

  // 谱行判定：有连线行 / 下方紧邻下划线带（印刷谱下划线与数字间有细缝，
  // 会单独成带被拒收）/ 宽高比中位数偏窄，且数字符号 ≥ 6
  const bottomPx = bottom;
  const underlineBelow = rejected.some(
    (r) =>
      r.hasLong &&
      r.ys > bottomPx &&
      r.ys - bottomPx <= Math.max(bh, 10),
  );
  const likelyNote = (hasLine || underlineBelow || medianAspect < 0.85) && digitCount >= 6;

  // 独立内容（调号/拍号/速度块，如「1 = A  4/4  ♩ = 88」）启发式：
  // 非谱行、符号不多、栏内横向跨度小，且位于页面上部或含宽扁符号（"="、分数线）
  let kind: DetectLineKind = 'text';
  if (likelyNote) {
    kind = 'note';
  } else if (allowMeta) {
    let xMin = 1;
    let xMax = 0;
    for (const m of mains) {
      const nx0 = (m.x0 - xs) / rw;
      const nx1 = (m.x1 - xs) / rw;
      if (nx0 < xMin) xMin = nx0;
      if (nx1 > xMax) xMax = nx1;
    }
    const rowCenter = (bandYs + bandYe) / 2 / h;
    const hasWideFlat = mains.some(
      (m) => (m.x1 - m.x0 + 1) / (m.y1 - m.y0 + 1) > 1.8 && m.x1 - m.x0 + 1 > medW,
    );
    if (mains.length <= 12 && xMax - xMin < 0.6 && (rowCenter < 0.3 || hasWideFlat)) {
      kind = 'meta';
    }
  }

  results.push({
    index: results.length,
    tokens: mains.map((t, i) => ({
      x0: t.x0 / w,
      y0: t.y0 / h,
      x1: t.x1 / w,
      y1: t.y1 / h,
      kind: kinds[i],
      label: labels[i] || undefined,
    })),
    bottom: bottom / h,
    likelyNote,
    kind,
  });
  return true;
}

/** 逐栏分行分析，结果追加到 results（token 坐标归一化到整页） */
function analyzeRegion(
  bin: Uint8Array,
  w: number,
  h: number,
  xs: number,
  xe: number,
  results: DetectResultLine[],
  rejected: RejectedRun[],
): void {
  // ---- 水平投影分行（区域内）----
  const rowDensity = new Int32Array(h);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let c = 0;
    for (let x = xs; x <= xe; x++) if (bin[base + x]) c++;
    rowDensity[y] = c;
  }
  let maxDensity = 0;
  for (let y = 0; y < h; y++) if (rowDensity[y] > maxDensity) maxDensity = rowDensity[y];
  const rowThr = maxDensity * 0.04;

  interface Band { ys: number; ye: number }
  const bands: Band[] = [];
  {
    let y = 0;
    while (y < h) {
      if (rowDensity[y] > rowThr) {
        const ys = y;
        while (y < h && rowDensity[y] > rowThr) y++;
        const ye = y - 1;
        if (ye - ys + 1 >= 3) bands.push({ ys, ye });
      } else {
        y++;
      }
    }
  }

  // ---- 逐带分析 ----
  for (const band of bands) {
    const bh = band.ye - band.ys + 1;

    // 每行最大水平连续墨长（用于识别连线行）
    const maxRun = new Int32Array(bh);
    for (let yy = band.ys; yy <= band.ye; yy++) {
      const base = yy * w;
      let run = 0;
      let mx = 0;
      for (let x = xs; x <= xe; x++) {
        if (bin[base + x]) {
          run++;
          if (run > mx) mx = run;
        } else {
          run = 0;
        }
      }
      maxRun[yy - band.ys] = mx;
    }

    // 细带（<8px）：含长横墨 = 下划线/连线带 → 拒收并记为屏障；
    // 无长横墨 = 高音点等小点带 → 照常切分，交给小点归并
    if (bh < 8) {
      let longRow = false;
      for (let i = 0; i < bh; i++) {
        if (maxRun[i] > bh * 4 && maxRun[i] > 8) longRow = true;
      }
      if (longRow) {
        rejected.push({ ys: band.ys, ye: band.ye, hasLong: true });
        continue;
      }
      const allRows: number[] = [];
      for (let yy = band.ys; yy <= band.ye; yy++) allRows.push(yy);
      if (!emitBand(bin, w, h, xs, xe, allRows, band.ys, band.ye, false, false, results, rejected)) {
        rejected.push({ ys: band.ys, ye: band.ye, hasLong: false });
      }
      continue;
    }

    let hasLine = false;
    const glyphRows: number[] = [];
    for (let i = 0; i < bh; i++) {
      if (maxRun[i] > bh * 2.2) hasLine = true;
      else glyphRows.push(band.ys + i);
    }
    if (!glyphRows.length) {
      rejected.push({ ys: band.ys, ye: band.ye, hasLong: true });
      continue;
    }
    if (!emitBand(bin, w, h, xs, xe, glyphRows, band.ys, band.ye, hasLine, true, results, rejected)) {
      rejected.push({ ys: band.ys, ye: band.ye, hasLong: hasLine });
    }
  }
}

export function detectLines(
  w: number,
  h: number,
  rgba: Uint8ClampedArray,
): DetectResultLine[] {
  const n = w * h;
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    gray[i] = ((rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000) | 0;
  }

  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[gray[i]]++;
  const thr = otsu(hist, n);
  let inkCount = 0;
  for (let i = 0; i < n; i++) if (gray[i] < thr) inkCount++;
  const darkIsInk = inkCount <= n / 2;
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    bin[i] = (darkIsInk ? gray[i] < thr : gray[i] > thr) ? 1 : 0;
  }

  // ---- 栏分割 + 逐栏分析 ----
  const results: DetectResultLine[] = [];
  const rejected: RejectedRun[] = [];
  const regions = splitColumns(bin, w, h);
  for (const r of regions) analyzeRegion(bin, w, h, r.xs, r.xe, results, rejected);

  // ---- 小点行归并（后处理）----
  // 八度点/附点若因行间空隙被切成独立行（印刷谱高低音点与数字间常有细缝），
  // 其符号整体远小于全局字形——并回相邻行最近符号。方向选择以被拒的
  // 下划线带为屏障：屏障隔开时（如高音点与上一行之间隔着上一行的下划线），
  // 强制并入另一侧，避免并错行。
  {
    const widths: number[] = [];
    for (const l of results) {
      for (const t of l.tokens) widths.push((t.x1 - t.x0) * w);
    }
    widths.sort((a, b) => a - b);
    const gMedW = widths[widths.length >> 1] || 1;

    const med = (arr: number[]) => {
      const s = [...arr].sort((a, b) => a - b);
      return s.length ? s[s.length >> 1] : 0;
    };

    const mergeTokensInto = (
      src: DetectResultLine,
      target: DetectResultLine,
    ): void => {
      for (const t of src.tokens) {
        const cx = ((t.x0 + t.x1) / 2) * w;
        let best: DetectToken | null = null;
        let bestDist = Infinity;
        for (const p of target.tokens) {
          const d = Math.abs(((p.x0 + p.x1) / 2) * w - cx);
          if (d < bestDist) {
            bestDist = d;
            best = p;
          }
        }
        if (best && bestDist <= gMedW * 1.2) {
          best.x0 = Math.min(best.x0, t.x0);
          best.y0 = Math.min(best.y0, t.y0);
          best.x1 = Math.max(best.x1, t.x1);
          best.y1 = Math.max(best.y1, t.y1);
        } else {
          target.tokens.push({ ...t, kind: 'dot' });
        }
      }
      target.tokens.sort((a, b) => a.x0 - b.x0);
      target.bottom = Math.max(target.bottom, src.bottom);
      // 归并后重估：并入的低音点会拉大符号高宽比，可能把数字行升回 note
      let aspectSum = 0;
      let digitCount = 0;
      for (const t of target.tokens) {
        aspectSum += (t.x1 - t.x0) / (t.y1 - t.y0);
        if (t.kind === 'digit') digitCount++;
      }
      if (
        !target.likelyNote &&
        digitCount >= 6 &&
        aspectSum / target.tokens.length < 0.85
      ) {
        target.likelyNote = true;
        target.kind = 'note';
      }
    };

    for (let i = results.length - 1; i >= 0; i--) {
      const l = results[i];
      const ws = l.tokens.map((t) => (t.x1 - t.x0) * w);
      const hs = l.tokens.map((t) => (t.y1 - t.y0) * h);
      // 小点带：符号整体远小于全局字形即参与归并（细带切出的碎块可能只有
      // 一两个 token，同样归并；下划线带已在带处理阶段拒收）
      if (med(ws) < gMedW * 0.45 && med(hs) < gMedW * 0.45) {
        const srcTop = Math.min(...l.tokens.map((t) => t.y0)) * h;
        const srcBot = Math.max(...l.tokens.map((t) => t.y1)) * h;
        const prev = results[i - 1];
        const next = results[i + 1];
        const prevBottom = prev
          ? Math.max(...prev.tokens.map((t) => t.y1)) * h
          : Infinity;
        const nextTop = next
          ? Math.min(...next.tokens.map((t) => t.y0)) * h
          : Infinity;
        const gapPrev = prev ? srcTop - prevBottom : Infinity;
        const gapNext = next ? nextTop - srcBot : Infinity;
        const canPrev = prev && gapPrev <= gMedW * 2.5;
        const canNext = next && gapNext <= gMedW * 2.5;
        // 就近归并：高音点贴近下一行、低音点贴近上一行，由间距自然决定
        if (canPrev && (!canNext || gapPrev <= gapNext)) {
          mergeTokensInto(l, prev);
          results.splice(i, 1);
        } else if (canNext) {
          mergeTokensInto(l, next);
          results.splice(i, 1);
        }
      }
    }
    results.forEach((l, i) => (l.index = i));
  }
  return results;
}

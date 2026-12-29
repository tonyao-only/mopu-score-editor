/**
 * 简谱版面分析（纯函数，Worker 中运行）。
 *
 * 算法（已在真实简谱照片上验证，见 IB-20261229-002）：
 *   1. 全图灰度 + Otsu 二值化（自动适应深色背景/负片）
 *   2. 水平投影分行（谱行、歌词行、标题行各自成带）
 *   3. 行内先剔除「连线行」（时值下划线/连音弧会把整行音符连成一片，
 *      表现为单行墨迹长度远超字高），再用列投影切分出单个符号框
 *   4. 小点（八度点/附点）并入最近数字；随后按宽高特征把符号分为
 *      数字 / 小点 / 小节线 / 延时线四类——锚点只生成在数字正下方
 *
 * 定位：启发式「提案」——识别结果仅为候选锚点，允许识别不全，
 * 由用户勾选接受、手动补插与编辑。
 */

/** 符号类型：digit=音符数字；dot=八度点/附点；bar=小节线；dash=延时线「-」 */
export type TokenKind = 'digit' | 'dot' | 'bar' | 'dash';

export interface DetectToken {
  /** 归一化 0..1 符号外接框（已并入其低音点/附点） */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 符号类型——锚点只生成在 digit 上 */
  kind: TokenKind;
}

/** 行类型：note=谱行；meta=调号/拍号/速度等独立内容块；text=歌词/标题等文本行 */
export type DetectLineKind = 'note' | 'meta' | 'text';

export interface DetectResultLine {
  index: number;
  tokens: DetectToken[];
  /** 行底（归一化）——锚点生成 y = bottom + pad，即音符数字下方 */
  bottom: number;
  /** 启发式：疑似谱行（有连线行或音符宽高比偏窄），用于默认勾选 */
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

  // ---- 水平投影分行 ----
  const rowDensity = new Int32Array(h);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let c = 0;
    for (let x = 0; x < w; x++) if (bin[base + x]) c++;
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
        if (ye - ys + 1 >= 8) bands.push({ ys, ye });
      } else {
        y++;
      }
    }
  }

  // ---- 逐行分析 ----
  const results: DetectResultLine[] = [];
  for (const band of bands) {
    const bh = band.ye - band.ys + 1;

    // 每行最大水平连续墨长（用于识别连线行）
    const maxRun = new Int32Array(bh);
    for (let yy = band.ys; yy <= band.ye; yy++) {
      const base = yy * w;
      let run = 0;
      let mx = 0;
      for (let x = 0; x < w; x++) {
        if (bin[base + x]) {
          run++;
          if (run > mx) mx = run;
        } else {
          run = 0;
        }
      }
      maxRun[yy - band.ys] = mx;
    }
    let hasLine = false;
    const glyphRows: number[] = [];
    for (let i = 0; i < bh; i++) {
      if (maxRun[i] > bh * 2.2) hasLine = true;
      else glyphRows.push(band.ys + i);
    }
    if (!glyphRows.length) continue;

    // 列投影（剔除连线行后）
    const colDensity = new Int32Array(w);
    for (const yy of glyphRows) {
      const base = yy * w;
      for (let x = 0; x < w; x++) if (bin[base + x]) colDensity[x]++;
    }

    // 切分 token
    interface Token { x0: number; y0: number; x1: number; y1: number }
    const tokens: Token[] = [];
    {
      let x = 0;
      while (x < w) {
        if (colDensity[x] > 0) {
          const xs = x;
          while (x < w && colDensity[x] > 0) x++;
          const xe = x - 1;
          let ty0 = -1;
          let ty1 = -1;
          for (const yy of glyphRows) {
            const base = yy * w;
            for (let xx = xs; xx <= xe; xx++) {
              if (bin[base + xx]) {
                if (ty0 === -1) ty0 = yy;
                ty1 = yy;
              }
            }
          }
          if (xe - xs + 1 >= 3 && ty0 !== -1) {
            tokens.push({ x0: xs, y0: ty0, x1: xe, y1: ty1 });
          }
        } else {
          x++;
        }
      }
    }
    if (!tokens.length) continue;

    // 小点并入最近音符
    const widths = tokens.map((t) => t.x1 - t.x0 + 1).sort((a, b) => a - b);
    const medW = widths[widths.length >> 1];
    const smalls = tokens.filter((t) => t.x1 - t.x0 + 1 < medW * 0.3);
    const mains = tokens.filter((t) => t.x1 - t.x0 + 1 >= medW * 0.3);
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
    if (!mains.length) continue;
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

    let bottom = 0;
    let aspectSum = 0;
    for (const m of mains) {
      if (m.y1 > bottom) bottom = m.y1;
      aspectSum += (m.x1 - m.x0 + 1) / (m.y1 - m.y0 + 1);
    }
    const medianAspect = aspectSum / mains.length;
    const digitCount = kinds.filter((k) => k === 'digit').length;
    const likelyNote = (hasLine || medianAspect < 0.85) && digitCount >= 6;

    // 独立内容（调号/拍号/速度块，如「1 = A  4/4  ♩ = 88」）启发式：
    // 非谱行、符号不多、横向跨度小，且位于页面上部或含宽扁符号（"="、分数线）
    let xMin = 1;
    let xMax = 0;
    for (const m of mains) {
      const nx0 = m.x0 / w;
      const nx1 = m.x1 / w;
      if (nx0 < xMin) xMin = nx0;
      if (nx1 > xMax) xMax = nx1;
    }
    const rowCenter = (band.ys + band.ye) / 2 / h;
    const hasWideFlat = mains.some(
      (m) => (m.x1 - m.x0 + 1) / (m.y1 - m.y0 + 1) > 1.8 && m.x1 - m.x0 + 1 > medW,
    );
    let kind: DetectLineKind = 'text';
    if (likelyNote) {
      kind = 'note';
    } else if (
      mains.length <= 12 &&
      xMax - xMin < 0.6 &&
      (rowCenter < 0.3 || hasWideFlat)
    ) {
      kind = 'meta';
    }

    results.push({
      index: results.length,
      tokens: mains.map((t, i) => ({
        x0: t.x0 / w,
        y0: t.y0 / h,
        x1: t.x1 / w,
        y1: t.y1 / h,
        kind: kinds[i],
      })),
      bottom: bottom / h,
      likelyNote,
      kind,
    });
  }

  // ---- 小点行归并（后处理）----
  // 八度点/附点若因行间空隙被切成独立行（裁剪紧凑的照片常见），
  // 其符号整体远小于全局字形——把每个小点并回相邻行（上一行=低音点，
  // 下一行=高音点）最近的符号，避免小点被误判为数字生成多余锚点。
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

    const tryMergeInto = (l: DetectResultLine, target: DetectResultLine): boolean => {
      for (const t of l.tokens) {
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
      target.bottom = Math.max(target.bottom, l.bottom);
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
      return true;
    };

    for (let i = results.length - 1; i >= 0; i--) {
      const l = results[i];
      const ws = l.tokens.map((t) => (t.x1 - t.x0) * w);
      const hs = l.tokens.map((t) => (t.y1 - t.y0) * h);
      if (med(ws) < gMedW * 0.45 && med(hs) < gMedW * 0.45 && l.tokens.length >= 3) {
        const prev = results[i - 1];
        const next = results[i + 1];
        // 优先并入上一行（低音点），上一行不存在或距离过远则试下一行（高音点）
        const gapPrev = prev ? (Math.min(...l.tokens.map((t) => t.y0)) - Math.max(...prev.tokens.map((t) => t.y1))) * h : Infinity;
        if (prev && gapPrev <= gMedW * 2.5) {
          tryMergeInto(l, prev);
          results.splice(i, 1);
        } else if (next) {
          const gapNext = (Math.min(...next.tokens.map((t) => t.y0)) - Math.max(...l.tokens.map((t) => t.y1))) * h;
          if (gapNext <= gMedW * 2.5) {
            tryMergeInto(l, next);
            results.splice(i, 1);
          }
        }
      }
    }
    results.forEach((l, i) => (l.index = i));
  }
  return results;
}

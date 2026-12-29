/**
 * 简谱数字结构化 OCR（纯函数，Worker 中运行，IB-20261229-006）。
 *
 * 不依赖字体模板——用拓扑/投影特征分类，跨字体（印刷谱/照片谱）更稳：
 *   1. 裁剪符号框 → 连通域剥离高低音点（只留最大域=数字本体）
 *   2. 紧致裁剪 → 最近邻缩放到 16x24
 *   3. 特征：封闭孔洞数与位置（Euler 数）、上/中/下横带填充率、
 *      左右半墨量比、竖直贯穿笔画数
 *   4. 判定规则（简谱只有 1-7 与 0）：
 *      - 1 孔：孔在下部且窄 → 6；孔居中且宽 → 0（休止）；孔在上部 → 无法判定
 *      - 0 孔：窄且竖贯 → 1；上横带宽+下空 → 7；上下均宽+中段左竖 → 5；
 *        上下均宽+中段左空 → 2；右半墨量显著大 → 3；中横带宽 → 4
 */

const GW = 16;
const GH = 24;

interface Features {
  holes: number;
  /** 孔洞中心相对行位置 0..1（顶部 0） */
  holeRow: number;
  /** 最大孔洞高度占字高比例（0 的孔贯穿全高，4/6 的孔只占一半左右） */
  holeHeight: number;
  /** 墨迹外接框宽高比 */
  aspect: number;
  /** 上 5 行 / 中带 / 下 5 行的最大横向填充率 */
  topBand: number;
  midBand: number;
  botBand: number;
  /** 底部 5 行最左 4 列墨量（2 的底横杠达左缘，3 的底部不达） */
  botLeft: number;
  /** 左半 / 右半墨量占比 */
  leftInk: number;
  rightInk: number;
  /** 竖直贯穿笔画数（列墨量 > 70% 行数） */
  vertStrokes: number;
}

export function digitFeatures(g: Uint8Array, W: number, H: number): Features {
  // 紧致裁剪
  let x0 = W;
  let x1 = -1;
  let y0 = H;
  let y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (g[y * W + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) {
    return {
      holes: 0, holeRow: 0, holeHeight: 0, aspect: 0,
      topBand: 0, midBand: 0, botBand: 0, botLeft: 0,
      leftInk: 0, rightInk: 0, vertStrokes: 0,
    };
  }
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;

  // 最近邻缩放到 GW x GH
  const s = new Uint8Array(GW * GH);
  for (let ry = 0; ry < GH; ry++) {
    const sy = y0 + Math.min(ch - 1, Math.floor(((ry + 0.5) / GH) * ch));
    for (let rx = 0; rx < GW; rx++) {
      const sx = x0 + Math.min(cw - 1, Math.floor(((rx + 0.5) / GW) * cw));
      s[ry * GW + rx] = g[sy * W + sx];
    }
  }

  // 孔洞：背景 4 连通从边界泛洪，未到达的背景区即孔洞
  const bg = new Uint8Array(GW * GH);
  const visited = new Uint8Array(GW * GH);
  for (let i = 0; i < GW * GH; i++) bg[i] = s[i] ? 0 : 1;
  const queue: number[] = [];
  for (let x = 0; x < GW; x++) {
    if (bg[x]) { visited[x] = 1; queue.push(x); }
    const b = (GH - 1) * GW + x;
    if (bg[b]) { visited[b] = 1; queue.push(b); }
  }
  for (let y = 0; y < GH; y++) {
    const l = y * GW;
    if (bg[l]) { visited[l] = 1; queue.push(l); }
    const r = y * GW + GW - 1;
    if (bg[r]) { visited[r] = 1; queue.push(r); }
  }
  let holes = 0;
  let holeRowSum = 0;
  let holeRowPixels = 0;
  let holeHeight = 0;
  while (queue.length) {
    const p = queue.pop() as number;
    const px = p % GW;
    const py = (p / GW) | 0;
    const nb = [
      px > 0 ? p - 1 : -1,
      px < GW - 1 ? p + 1 : -1,
      py > 0 ? p - GW : -1,
      py < GH - 1 ? p + GW : -1,
    ];
    for (const q of nb) {
      if (q >= 0 && bg[q] && !visited[q]) {
        visited[q] = 1;
        queue.push(q);
      }
    }
  }
  const holeSeen = new Uint8Array(GW * GH);
  for (let i = 0; i < GW * GH; i++) {
    if (bg[i] && !visited[i] && !holeSeen[i]) {
      holes++;
      const comp: number[] = [i];
      holeSeen[i] = 1;
      let hMin = GH;
      let hMax = -1;
      while (comp.length) {
        const p = comp.pop() as number;
        const px = p % GW;
        const py = (p / GW) | 0;
        holeRowSum += py;
        holeRowPixels++;
        if (py < hMin) hMin = py;
        if (py > hMax) hMax = py;
        const nb = [
          px > 0 ? p - 1 : -1,
          px < GW - 1 ? p + 1 : -1,
          py > 0 ? p - GW : -1,
          py < GH - 1 ? p + GW : -1,
        ];
        for (const q of nb) {
          if (q >= 0 && bg[q] && !visited[q] && !holeSeen[q]) {
            holeSeen[q] = 1;
            comp.push(q);
          }
        }
      }
      const hh = (hMax - hMin + 1) / GH;
      if (hh > holeHeight) holeHeight = hh;
    }
  }

  // 横带填充率与左右墨量
  const rowFill = (r0: number, r1: number): number => {
    let mx = 0;
    for (let r = r0; r <= r1; r++) {
      let lo = GW;
      let hi = -1;
      for (let x = 0; x < GW; x++) {
        if (s[r * GW + x]) {
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
      }
      if (hi >= 0 && hi - lo + 1 > mx) mx = hi - lo + 1;
    }
    return mx / GW;
  };
  const halfInk = (x0c: number, x1c: number): number => {
    let n = 0;
    for (let r = 0; r < GH; r++) {
      for (let x = x0c; x <= x1c; x++) if (s[r * GW + x]) n++;
    }
    return n / (GH * (x1c - x0c + 1));
  };
  let vertStrokes = 0;
  for (let x = 0; x < GW; x++) {
    let c = 0;
    for (let r = 0; r < GH; r++) if (s[r * GW + x]) c++;
    if (c > GH * 0.7) vertStrokes++;
  }
  // 底部 5 行最左 4 列墨量
  let botLeftN = 0;
  for (let r = GH - 5; r < GH; r++) {
    for (let x = 0; x < 4; x++) if (s[r * GW + x]) botLeftN++;
  }

  return {
    holes,
    holeRow: holeRowPixels ? holeRowSum / holeRowPixels / GH : 0,
    holeHeight,
    aspect: cw / ch,
    topBand: rowFill(0, 4),
    midBand: rowFill(10, 14),
    botBand: rowFill(GH - 5, GH - 1),
    botLeft: botLeftN / 20,
    leftInk: halfInk(0, GW / 2 - 1),
    rightInk: halfInk(GW / 2, GW - 1),
    vertStrokes,
  };
}

/** 结构规则判定数字（简谱数字集 1-7、0；无法判定返回空串）。
 * 阈值依据 4 种字体的特征实测分布调定（黑体/雅黑粗/Arial 粗/Times 粗）。 */
export function classifyDigit(f: Features): string {
  if (f.holes === 1) {
    // 0（休止）：孔贯穿全高（高度 > 55%）
    if (f.holeHeight > 0.55) return '0';
    // 4（闭式）：孔小、上下都空、中横带（crossbar）宽
    if (f.topBand < 0.5 && f.botBand < 0.5 && f.midBand > 0.7) return '4';
    // 6：顶部窄（开口）、下部宽（闭环）
    if (f.topBand < 0.65 && f.botBand > 0.6) return '6';
    // 兜底：孔偏下即 6
    if (f.holeRow > 0.45) return '6';
    return '';
  }
  if (f.holes === 0) {
    // 1：显著窄，或较窄且有竖贯笔画且中段不宽
    if (f.aspect < 0.5 || (f.aspect < 0.62 && f.vertStrokes >= 3 && f.midBand < 0.6)) {
      return '1';
    }
    // 7：上横带宽、中下空
    if (f.topBand > 0.85 && f.midBand < 0.45 && f.botBand < 0.5) return '7';
    // 6（开式）：顶部窄、中下宽
    if (f.topBand < 0.65 && f.midBand > 0.75 && f.botBand > 0.6) return '6';
    // 5：中段宽（左竖+右环），上下都宽
    if (f.midBand > 0.75 && f.topBand > 0.6 && f.botBand > 0.6) return '5';
    // 2：上宽下宽、中段空（斜笔）、左右墨量接近
    if (
      f.topBand > 0.6 &&
      f.botBand > 0.85 &&
      f.midBand < 0.45 &&
      f.rightInk < f.leftInk * 1.35
    ) {
      return '2';
    }
    // 3：右半墨量显著大于左半
    if (
      f.topBand > 0.6 &&
      f.botBand > 0.6 &&
      f.rightInk > f.leftInk * 1.4 &&
      f.midBand >= 0.38 &&
      f.midBand <= 0.75
    ) {
      return '3';
    }
    return '';
  }
  return '';
}

/**
 * 对二值图中的一个符号框做 OCR：
 * 连通域剥离小点（只保留最大域），紧致化后分类。
 * 返回 '1'..'7'、'0' 或 ''（无法判定）。
 */
export function ocrDigitAt(
  bin: Uint8Array,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): string {
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  if (cw < 3 || ch < 5) return '';
  const crop = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const base = (y0 + y) * w + x0;
    for (let x = 0; x < cw; x++) crop[y * cw + x] = bin[base + x];
  }
  // 连通域（4 连通）取最大
  const seen = new Uint8Array(cw * ch);
  let bestComp: number[] | null = null;
  for (let i = 0; i < cw * ch; i++) {
    if (crop[i] && !seen[i]) {
      const comp: number[] = [i];
      seen[i] = 1;
      const cur: number[] = [i];
      while (cur.length) {
        const p = cur.pop() as number;
        const px = p % cw;
        const py = (p / cw) | 0;
        const nb = [
          px > 0 ? p - 1 : -1,
          px < cw - 1 ? p + 1 : -1,
          py > 0 ? p - cw : -1,
          py < ch - 1 ? p + cw : -1,
        ];
        for (const q of nb) {
          if (q >= 0 && crop[q] && !seen[q]) {
            seen[q] = 1;
            cur.push(q);
            comp.push(q);
          }
        }
      }
      if (!bestComp || comp.length > bestComp.length) bestComp = comp;
    }
  }
  if (!bestComp) return '';
  const glyph = new Uint8Array(cw * ch);
  for (const p of bestComp) glyph[p] = 1;
  return classifyDigit(digitFeatures(glyph, cw, ch));
}

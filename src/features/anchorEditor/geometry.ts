/**
 * 锚点编辑模块 · 几何层（IB-20261229-029）。
 *
 * 行域/锚点的全部归一化几何：常量、图标占用带换算、域框并集计算、
 * 重叠判定、域内 y 同步。纯数据函数，无任何 UI 依赖——
 * UI 组件（画布/面板）经 store 门面间接使用，不直接触碰本层。
 */

import { clamp01, type JianpuAnchor, type JianpuDoc, type JianpuRowDomain } from '@/domain/jianpu';

/** 锚点中心位于数字底缘下方的偏移：图标圆环挂在数字下 */
export const ANCHOR_Y_OFFSET = 0.01;
/** 行域在识别 bbox 下方追加的锚点占用带高度 */
export const DOMAIN_ANCHOR_BAND = 0.024;
/** 基于锚点点位反推域框时，向上覆盖数字字形的高度 */
export const DOMAIN_DIGIT_BAND = 0.03;
/** 行域最小宽高兜底 */
export const DOMAIN_MIN_SIZE = 0.03;
/**
 * 锚点图标（16px）的半高/半宽（像素）：域外扩以图标实际外缘为准，
 * 底边贴齐图标底缘（微小间隙即可，视觉上不重叠）。
 */
export const ANCHOR_ICON_HALF_PX = 8;

/** 锚点图标占用带（归一化页面高度）：固定像素随页面渲染高度换算 */
export function iconHalfNorm(pageH: number | undefined, zoom: number): number {
  const stageH = (pageH ?? 0) * zoom;
  return stageH > 0 ? ANCHOR_ICON_HALF_PX / stageH : 0;
}

/**
 * 域几何（识别区域 ∪ 锚点图标外接范围）：
 * 域的实际空间 = 算法识别 bbox 与全部锚点图标（含左右/上下外扩）的并集，
 * 保证锚点图标任何长宽比页面、任何缩放下都落在域框内。
 */
export function domainRectFrom(
  page: { width?: number; height?: number } | undefined,
  zoom: number,
  bb: { x0: number; y0: number; x1: number; y1: number },
  pts: { x: number; y: number }[],
): { x: number; y: number; w: number; h: number } {
  const pv = iconHalfNorm(page?.height, zoom);
  const ph = iconHalfNorm(page?.width, zoom);
  let x0 = bb.x0;
  let y0 = bb.y0;
  let x1 = bb.x1;
  let y1 = bb.y1;
  for (const p of pts) {
    x0 = Math.min(x0, p.x - ph);
    x1 = Math.max(x1, p.x + ph);
    y0 = Math.min(y0, p.y - pv);
    y1 = Math.max(y1, p.y + pv);
  }
  const x = clamp01(x0);
  const y = clamp01(y0);
  return {
    x,
    y,
    w: Math.max(DOMAIN_MIN_SIZE, Math.min(x1 - x0, 1 - x)),
    h: Math.max(DOMAIN_MIN_SIZE, Math.min(y1 - y0, 1 - y)),
  };
}

/** 两行域矩形是否相交（开区间语义：边界相触不算重叠） */
export function domainsOverlap(
  a: Pick<JianpuRowDomain, 'x' | 'y' | 'w' | 'h'>,
  b: Pick<JianpuRowDomain, 'x' | 'y' | 'w' | 'h'>,
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** 域内所有锚点 y 对齐到指定基准锚点的 y（数据层纯函数） */
export function syncDomainY(doc: JianpuDoc, dom: JianpuRowDomain, baseAnchorId: string): void {
  const base = doc.anchors.find((e) => e.id === baseAnchorId);
  if (!base) return;
  for (const a of doc.anchors) {
    if (a.domainId === dom.id) a.y = base.y;
  }
}

/** 按锚点计算域水平边界（图标半宽归一化边距，与拖拽钳制同口径） */
export function domainHorizontalBounds(
  dom: JianpuRowDomain,
  pageW: number | undefined,
  zoom: number,
): { lo: number; hi: number } {
  const m = iconHalfNorm(pageW, zoom) + 0.001;
  const lo = Math.min(dom.x + m, dom.x + dom.w - m);
  const hi = Math.max(dom.x + m, dom.x + dom.w - m);
  return { lo, hi };
}

/** 域内锚点成员（升序按 x） */
export function domainMembers(doc: JianpuDoc, domainId: string): JianpuAnchor[] {
  return doc.anchors
    .filter((a) => a.domainId === domainId)
    .sort((p, q) => p.x - q.x);
}

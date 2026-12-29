/**
 * 简谱锚点数据模型
 *
 * 规范序列：`doc.anchors` 数组顺序即锚点全局顺序（seq = 数组下标 + 1）。
 * 任何插入/删除都必须通过本模块的原子操作完成，保证后续锚点位置（序号）自动重排——
 * 后续绝大多数功能（功能标记、歌词对齐、曲式绑定等）都以锚点序列为基准。
 */

export interface JianpuPage {
  id: string;
  name: string;
  dataUrl: string;
  /** 原始图片像素尺寸 */
  width: number;
  height: number;
  /** 图片未就绪（持久化时剥离了大图，需重新导入） */
  needsImage?: boolean;
}

/** 锚点：指向页面图片上的一个音符位置（音符数字下方） */
export interface JianpuAnchor {
  id: string;
  /** 页索引（doc.pages 下标） */
  page: number;
  /** 页内行号（识别行索引；-1 = 手动/未分组） */
  line: number;
  /** 音符文本（如 "6·" "1" "2"，空 = 待补） */
  label: string;
  /** 归一化坐标 0..1（相对页面图片宽高），锚尖位置 = 音符下方 */
  x: number;
  y: number;
  source: 'auto' | 'manual';
}

/** 独立内容类型 */
export type MetaKind = 'key' | 'time' | 'tempo' | 'title' | 'other';

export const META_KIND_NAMES: Record<MetaKind, string> = {
  key: '调号',
  time: '拍号',
  tempo: '速度',
  title: '标题',
  other: '其他',
};

/**
 * 独立内容：调号/拍号/速度等非音符信息块（如「1 = A  4/4  ♩ = 88」）。
 * 不参与锚点序列——后续功能以音符锚点为基准，独立内容单独管理。
 */
export interface JianpuMeta {
  id: string;
  /** 页索引（doc.pages 下标） */
  page: number;
  kind: MetaKind;
  /** 内容文本（如 "1=A"，可编辑） */
  text: string;
  /** 归一化外接框 0..1（相对页面图片宽高） */
  x: number;
  y: number;
  w: number;
  h: number;
  source: 'auto' | 'manual';
}

export interface JianpuDoc {
  id: string;
  title: string;
  pages: JianpuPage[];
  /** 规范序列：按读序（页→行→从左到右）与插入操作维护 */
  anchors: JianpuAnchor[];
  /** 独立内容（调号/拍号/速度等），与锚点序列无关 */
  metas: JianpuMeta[];
}

export function newId(): string {
  return (
    'a' +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 8)
  );
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * 读序比较：页 → 识别行序 → 行内 x（从左到右）。
 * 行号优先于 y：多栏谱面的检测行号已按「左栏全部行 → 右栏全部行」生成，
 * 按 y 排序会左右栏交错，按行号才是正确读序。手动锚点（line=-1）退回 y,x。
 */
export function cmpReading(
  a: Pick<JianpuAnchor, 'page' | 'line' | 'y' | 'x'>,
  b: Pick<JianpuAnchor, 'page' | 'line' | 'y' | 'x'>,
): number {
  if (a.page !== b.page) return a.page - b.page;
  if (a.line >= 0 && b.line >= 0 && a.line !== b.line) return a.line - b.line;
  return a.y - b.y || a.x - b.x;
}

export function makeAnchor(
  data: Omit<JianpuAnchor, 'id'>,
): JianpuAnchor {
  return { id: newId(), ...data };
}

/**
 * 按读序插入一批锚点（识别结果整体落位用）：
 * 对每个新锚点找到第一个读序在其后的既有锚点并插入其前，
 * 其余锚点顺序自动后移（位置变化由此统一处理）。
 */
export function insertAnchorsReadingOrder(
  doc: JianpuDoc,
  list: JianpuAnchor[],
): void {
  for (const a of list) {
    const idx = doc.anchors.findIndex((e) => cmpReading(e, a) > 0);
    if (idx === -1) doc.anchors.push(a);
    else doc.anchors.splice(idx, 0, a);
  }
}

/** 在指定锚点之后插入（手动精确插入）：其后所有锚点序号 +1 */
export function insertAnchorAfter(
  doc: JianpuDoc,
  afterId: string,
  anchor: JianpuAnchor,
): boolean {
  const idx = doc.anchors.findIndex((e) => e.id === afterId);
  if (idx === -1) return false;
  doc.anchors.splice(idx + 1, 0, anchor);
  return true;
}

/** 删除锚点：其后所有锚点序号 -1 */
export function removeAnchor(doc: JianpuDoc, id: string): void {
  const idx = doc.anchors.findIndex((e) => e.id === id);
  if (idx !== -1) doc.anchors.splice(idx, 1);
}

/** 序列内前移/后移一位（跨行/跨页允许，序号随之互换） */
export function shiftAnchor(doc: JianpuDoc, id: string, delta: -1 | 1): void {
  const idx = doc.anchors.findIndex((e) => e.id === id);
  const to = idx + delta;
  if (idx === -1 || to < 0 || to >= doc.anchors.length) return;
  const [a] = doc.anchors.splice(idx, 1);
  doc.anchors.splice(to, 0, a);
}

/** 锚点全局序号（1 起） */
export function seqOf(doc: JianpuDoc, id: string): number {
  return doc.anchors.findIndex((e) => e.id === id) + 1;
}

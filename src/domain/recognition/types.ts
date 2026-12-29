/**
 * 识别规则层共享类型（IB-20261229-029）。
 *
 * 架构分层：算法管线（jianpuDetect.ts：二值化/投影/分栏/分行/切分）
 * 与识别规则（本目录：符号语义分类、行分类、标签识别）解耦——
 * 管线只产出「几何 token + 行统计」，语义判定全部委托给规则集。
 * 当前仅数字识别（digitRules）；后续特殊符号、歌词文字等识别
 * 按同一 RecognizeRules 接口扩展，注册新规则集即可，无需改算法。
 */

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
  /** 结构识别结果（digit 符号：1-7 或 0；无法判定为 undefined） */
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

/** 待分类符号的几何特征（像素） */
export interface TokenGeo {
  width: number;
  height: number;
}

/** 符号分类上下文：所在带的统计量（像素） */
export interface TokenClassCtx {
  /** 带内主符号宽度中位数 */
  medW: number;
  /** 带内主符号高度中位数 */
  medH: number;
  /** 带高 */
  bandHeight: number;
}

/** 行分类统计量（管线从几何结果聚合） */
export interface LineClassStats {
  /** 带内主符号数 */
  tokenCount: number;
  /** 分类为 digit 的符号数 */
  digitCount: number;
  /** 主符号宽高比中位数 */
  medianAspect: number;
  /** 带内含连线行（时值线横贯） */
  hasLine: boolean;
  /** 下方紧邻被拒收的下划线带 */
  underlineBelow: boolean;
  /** 栏内横向跨度（归一化，相对栏宽） */
  hSpan: number;
  /** 行中心纵向位置（归一化，相对整页高） */
  rowCenter: number;
  /** 存在宽扁符号（如 "="、分数线） */
  hasWideFlat: boolean;
  /** 管线允许该带判成独立内容（栏位置约束等） */
  allowMeta: boolean;
}

/** 行全量统计（isLikelyNote 判定结果附带的最终分类入参） */
export type LineFullStats = LineClassStats & { likelyNote: boolean };

/** 结构识别入参（二值图 + 符号外接框像素） */
export interface LabelCtx {
  bin: Uint8Array;
  w: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  kind: TokenKind;
}

/**
 * 识别规则集接口：算法管线在每个判定点委托本接口。
 * 新识别场景（特殊符号/文字）实现一份新规则集即可接入，算法零改动。
 */
export interface RecognizeRules {
  /** 规则集标识 */
  id: string;
  /** 规则集说明 */
  describe: string;
  /** 符号分类：几何 + 带统计 → 语义类别 */
  classifyToken(t: TokenGeo, ctx: TokenClassCtx): TokenKind;
  /** 候选谱行判定（识别结果的默认勾选依据） */
  isLikelyNote(s: LineClassStats): boolean;
  /** 行类型判定 */
  classifyLine(s: LineFullStats): DetectLineKind;
  /** 结构识别：符号 → 标签（无标签返回 undefined） */
  labelToken?(c: LabelCtx): string | undefined;
}

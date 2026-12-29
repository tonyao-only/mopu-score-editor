/**
 * 锚点序列 → 简谱草稿生成（纯函数，无 UI 依赖）。
 *
 * 输入：JianpuDoc（锚点规范序列 + 行域 + 独立内容）。
 * 输出：结构化草稿（行 = 行域读序，音符 = 标签解析结果）与可复制的
 *       DSL 风格文本。识别不全/标签待补的位置以 ? 占位，由用户补齐后
 *       再导出到完整简谱格式（时值/小节线推断属后续迭代）。
 *
 * 标签记法（与 12_乐谱编辑器简谱 DSL 兼容的子集）：
 *   [b#]数字['  ,  .  _]*   例如 6 / 1' / 3, / 2__ / 5._ / 6·
 *   ' 高八度点 · , 低八度点 · ./· 附点 · _ 减时线（每多一层减半）
 */

import {
  cmpReadingDoc,
  type JianpuAnchor,
  type JianpuDoc,
  type MetaKind,
} from './jianpu';

/** 单个标签的解析结果 */
export interface ParsedNote {
  /** 主体数字 0-7（0 = 休止）；'' = 无有效数字 */
  digit: string;
  /** 升降记号（'' | '#' | 'b'） */
  accidental: string;
  /** 八度偏移：' 计 +1，, 计 -1 */
  octave: number;
  /** 附点数 */
  dotted: number;
  /** 减时线层数 */
  beams: number;
  /** 是否解析为合法单音符 */
  valid: boolean;
  /** 解析提示（无效字符、连写多数字等），空 = 无问题 */
  issues: string[];
}

/** 草稿音符：锚点 + 解析结果 */
export interface DraftNote {
  /** 锚点全局序号（1 起，= doc.anchors 下标 + 1） */
  seq: number;
  anchorId: string;
  label: string;
  parsed: ParsedNote;
}

/** 草稿行：一个行域（或一组未入域锚点）= 简谱一行 */
export interface DraftRow {
  /** 显示标题（行域 R{n} / 未入域） */
  title: string;
  domainId: string | null;
  page: number;
  notes: DraftNote[];
}

/** 草稿头部条目（来自独立内容） */
export interface DraftMeta {
  kind: MetaKind;
  text: string;
}

export interface JianpuDraft {
  title: string;
  metas: DraftMeta[];
  rows: DraftRow[];
  /** 统计：锚点总数 / 待补（无标签或无数字）/ 解析异常 */
  total: number;
  missing: number;
  invalid: number;
  rests: number;
}

/** 全角/易混字符归一化，避免用户输入法导致的解析失败 */
function normalizeLabel(label: string): string {
  return label
    .replace(/·/g, '.')
    .replace(/。/g, '.')
    .replace(/[＇'ʼ']/g, "'")
    .replace(/，/g, ',')
    .replace(/\s+/g, '');
}

/** 解析单个音符标签；不含数字或含非法字符视为 invalid（issue 说明原因） */
export function parseNoteLabel(label: string): ParsedNote {
  const issues: string[] = [];
  const s = normalizeLabel(label);
  const m = /^([#b]?)([0-7])(.*)$/.exec(s);
  if (!m) {
    if (s) issues.push(`无法解析音符「${label}」（需含数字 0-7）`);
    return {
      digit: '',
      accidental: '',
      octave: 0,
      dotted: 0,
      beams: 0,
      valid: false,
      issues,
    };
  }
  const [, accidental, digit, suffix] = m;
  let octave = 0;
  let dotted = 0;
  let beams = 0;
  for (const ch of suffix) {
    if (ch === "'") octave++;
    else if (ch === ',') octave--;
    else if (ch === '.') dotted++;
    else if (ch === '_') beams++;
    else if (!/[0-7]/.test(ch)) issues.push(`「${label}」含无法识别的记号「${ch}」`);
  }
  // 连写多数字（如双倚音 35）：第一个数字后紧跟数字，单音符记法无法表达
  if (/^[0-7]/.test(suffix)) {
    issues.push(`「${label}」为多数字连写，请拆分或改用倚音记法`);
  }
  return {
    digit,
    accidental,
    octave,
    dotted,
    beams,
    valid: issues.length === 0,
    issues,
  };
}

/** 解析结果 → 规范化记号文本（休止为 0；无效原样返回，缺标签返回 ?） */
export function noteToken(label: string): string {
  const p = parseNoteLabel(label);
  if (!p.digit) return label.trim() || '?';
  if (!p.valid) return label.trim();
  return (
    p.accidental +
    p.digit +
    "'".repeat(Math.max(0, p.octave)) +
    ','.repeat(Math.max(0, -p.octave)) +
    '.'.repeat(p.dotted) +
    '_'.repeat(p.beams)
  );
}

/** 行域内锚点按 x 升序；未入域锚点组按读序（y,x）排序 */
function sortRow(doc: JianpuDoc, domainId: string | null, list: JianpuAnchor[]): JianpuAnchor[] {
  if (domainId) return [...list].sort((a, b) => a.x - b.x);
  return [...list].sort((a, b) => cmpReadingDoc(doc, a, b));
}

/**
 * 生成草稿：行域按数组序（= 读序）逐行成行；
 * 未入域锚点按（页,识别行）归组附在行域行之后。
 */
export function generateDraft(doc: JianpuDoc): JianpuDraft {
  const rows: DraftRow[] = [];
  const used = new Set<string>();
  const seqMap = new Map<string, number>();
  doc.anchors.forEach((a, i) => seqMap.set(a.id, i + 1));
  const toNote = (a: JianpuAnchor): DraftNote => ({
    seq: seqMap.get(a.id) ?? 0,
    anchorId: a.id,
    label: a.label,
    parsed: parseNoteLabel(a.label),
  });

  doc.domains.forEach((dom, i) => {
    const members = doc.anchors.filter(
      (a) => a.domainId === dom.id && !used.has(a.id),
    );
    if (!members.length) return;
    for (const a of members) used.add(a.id);
    rows.push({
      title: `行域 R${i + 1} · 第 ${dom.page + 1} 页`,
      domainId: dom.id,
      page: dom.page,
      notes: sortRow(doc, dom.id, members).map(toNote),
    });
  });

  // 未入域锚点：按（页,识别行）分组（手动锚点 line=-1 同页归一组）
  const loose = doc.anchors.filter((a) => !used.has(a.id));
  if (loose.length) {
    const groups = new Map<string, JianpuAnchor[]>();
    for (const a of loose) {
      const key = `${a.page}:${a.line}`;
      const list = groups.get(key) ?? [];
      list.push(a);
      groups.set(key, list);
    }
    const ordered = [...groups.entries()].sort(([ka], [kb]) => {
      const [pa, la] = ka.split(':').map(Number);
      const [pb, lb] = kb.split(':').map(Number);
      return pa - pb || la - lb;
    });
    for (const [key, list] of ordered) {
      const [page, line] = key.split(':').map(Number);
      rows.push({
        title: `未入域 · 第 ${page + 1} 页${line >= 0 ? ` · 识别行 ${line + 1}` : ''}`,
        domainId: null,
        page,
        notes: sortRow(doc, null, list).map(toNote),
      });
    }
  }

  const all = rows.flatMap((r) => r.notes);
  const metas: DraftMeta[] = (['key', 'time', 'tempo', 'title', 'other'] as MetaKind[])
    .map((kind) => {
      const m = doc.metas.find((e) => e.kind === kind && e.text.trim());
      return m ? { kind, text: m.text.trim() } : null;
    })
    .filter((e): e is DraftMeta => e !== null);

  const missing = all.filter((n) => !parseHasDigit(n.label)).length;
  const invalid = all.filter(
    (n) => parseHasDigit(n.label) && !parseNoteLabel(n.label).valid,
  ).length;
  const rests = all.filter((n) => parseNoteLabel(n.label).digit === '0').length;

  return {
    title: doc.title,
    metas,
    rows,
    total: all.length,
    missing,
    invalid,
    rests,
  };
}

function parseHasDigit(label: string): boolean {
  return /^[#b]?[0-7]/.test(normalizeLabel(label));
}

const META_LINE: Record<MetaKind, string> = {
  key: 'key',
  time: 'time',
  tempo: 'tempo',
  title: 'title',
  other: 'other',
};

/** 草稿 → DSL 风格文本（头部独立内容 + 逐行音符；? = 待补） */
export function draftToText(draft: JianpuDraft): string {
  const out: string[] = [];
  out.push(`// 简谱草稿（锚点序列自动生成；? = 待补标签）`);
  out.push(`title: ${draft.title}`);
  for (const m of draft.metas) out.push(`${META_LINE[m.kind]}: ${m.text}`);
  if (draft.total) {
    const warn: string[] = [];
    if (draft.missing) warn.push(`待补 ${draft.missing}`);
    if (draft.invalid) warn.push(`异常 ${draft.invalid}`);
    if (warn.length) out.push(`// 注意：${warn.join(' · ')}`);
  }
  out.push('');
  for (const row of draft.rows) {
    out.push(
      `// ${row.title} · ${row.notes.length} 音（序号 ${row.notes[0]?.seq ?? '-'}-${row.notes[row.notes.length - 1]?.seq ?? '-'}）`,
    );
    out.push(row.notes.map((n) => noteToken(n.label)).join(' '));
  }
  if (!draft.rows.length) out.push('//（暂无锚点：先识别/添加锚点再生成草稿）');
  return out.join('\n');
}

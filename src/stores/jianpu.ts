/**
 * 简谱工作台状态：页面图片、锚点规范序列、识别结果、视图状态。
 * 持久化：锚点与页面元数据写 localStorage；图片 dataUrl 过大时自动剥离（needsImage 标记）。
 */
import { defineStore, acceptHMRUpdate } from 'pinia';
import {
  clamp01,
  cmpReading,
  insertAnchorAfter,
  insertAnchorsReadingOrder,
  makeAnchor,
  newId,
  removeAnchor,
  shiftAnchor,
  type JianpuAnchor,
  type JianpuDoc,
  type JianpuMeta,
  type MetaKind,
} from '@/domain/jianpu';
import { runDetect } from '@/domain/jianpuDetectClient';
import type { DetectResultLine } from '@/domain/jianpuDetect';

const LS_KEY = 'score-editor:jianpu:doc:v1';

function emptyDoc(): JianpuDoc {
  return { id: newId(), title: '未命名简谱', pages: [], anchors: [], metas: [] };
}

function loadDoc(): JianpuDoc | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const doc = JSON.parse(raw) as JianpuDoc;
    if (!doc || !Array.isArray(doc.anchors) || !Array.isArray(doc.pages)) {
      return null;
    }
    // 旧版本数据无 metas 字段，兼容补齐
    if (!Array.isArray(doc.metas)) doc.metas = [];
    return doc;
  } catch {
    return null;
  }
}

function saveDoc(doc: JianpuDoc): void {
  const write = (d: JianpuDoc) => localStorage.setItem(LS_KEY, JSON.stringify(d));
  try {
    write(doc);
  } catch {
    // 图片过大超配额：剥离 dataUrl 后重试（锚点保留，重开需重新导入图片）
    try {
      write({
        ...doc,
        pages: doc.pages.map((p) => ({ ...p, dataUrl: '', needsImage: true })),
      });
    } catch {
      /* 存储不可用时静默放弃 */
    }
  }
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = dataUrl;
  });
}

export const useJianpuStore = defineStore('jianpu', {
  state: () => ({
    doc: loadDoc() ?? emptyDoc(),
    currentPage: 0,
    selectedAnchorId: null as string | null,
    /** 添加模式：点击画布即生成锚点 */
    addMode: false,
    /** 画布覆盖层：是否显示音符锚点（独立内容始终显示） */
    showAnchors: true,
    /** 当前选中的独立内容 id */
    selectedMetaId: null as string | null,
    /** 指定插入位置：在哪个锚点之后插入（下次画布点击生效，限同页） */
    pendingAfterId: null as string | null,
    zoom: 1,
    detecting: false,
    /** 当前页最近一次识别结果 */
    detectedLines: [] as DetectResultLine[],
    /** 勾选接受的行索引 */
    selectedLines: [] as number[],
    lastMessage: '',
  }),

  getters: {
    page(state): JianpuDoc['pages'][number] | null {
      return state.doc.pages[state.currentPage] ?? null;
    },
    pageCount(state): number {
      return state.doc.pages.length;
    },
    anchorCount(state): number {
      return state.doc.anchors.length;
    },
    metaCount(state): number {
      return state.doc.metas.length;
    },
    /** 当前页锚点数（工具栏「清空本页」可用性） */
    pageAnchorsCount(state): number {
      return state.doc.anchors.filter((a) => a.page === state.currentPage).length;
    },
  },

  actions: {
    /** 导入图片：多张按顺序作为多页；优先回填 needsImage 的空页 */
    async importFiles(files: File[] | FileList) {
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (!list.length) return;
      const emptyIdx = this.doc.pages.findIndex((p) => p.needsImage);
      for (const file of list) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.onerror = () => reject(new Error('读取文件失败'));
          r.readAsDataURL(file);
        });
        const img = await loadImage(dataUrl);
        const page = {
          id: newId(),
          name: file.name,
          dataUrl,
          width: img.naturalWidth,
          height: img.naturalHeight,
          needsImage: false,
        };
        if (emptyIdx >= 0 && this.doc.pages[emptyIdx]?.needsImage) {
          const keep = this.doc.pages[emptyIdx];
          this.doc.pages[emptyIdx] = { ...keep, ...page };
        } else {
          this.doc.pages.push(page);
        }
      }
      this.doc.pages = [...this.doc.pages];
      this.currentPage = Math.min(this.currentPage, this.doc.pages.length - 1);
      this.lastMessage = `已导入 ${list.length} 张图片`;
    },

    /** 识别当前页：缩放 → Worker 版面分析 → 行候选 */
    async detectCurrentPage() {
      const page = this.page;
      if (!page?.dataUrl) {
        this.lastMessage = '请先导入页面图片';
        return;
      }
      this.detecting = true;
      this.lastMessage = '';
      try {
        const img = await loadImage(page.dataUrl);
        // 分辨率上限 2200px：保证小字号/长页面谱面的数字足够清晰（Worker 端约 300ms 级）
        const scale = Math.min(1, 2200 / img.naturalWidth);
        const cw = Math.max(1, Math.round(img.naturalWidth * scale));
        const ch = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 不可用');
        ctx.drawImage(img, 0, 0, cw, ch);
        const imageData = ctx.getImageData(0, 0, cw, ch);
        const lines = await runDetect(imageData);
        this.detectedLines = lines;
        this.selectedLines = lines
          .filter((l) => l.likelyNote)
          .map((l) => l.index);
        this.lastMessage = lines.length
          ? `识别到 ${lines.length} 行（含调号/拍号等独立内容），请确认勾选后生成`
          : '未识别到内容，可手动添加锚点';
      } catch (err) {
        this.lastMessage = err instanceof Error ? err.message : '识别失败';
      } finally {
        this.detecting = false;
      }
    },

    toggleLine(index: number) {
      const i = this.selectedLines.indexOf(index);
      if (i === -1) this.selectedLines.push(index);
      else this.selectedLines.splice(i, 1);
      this.selectedLines = [...this.selectedLines].sort((a, b) => a - b);
    },

    /**
     * 接受勾选行：
     * - 谱行/文本行 → 每个数字符号在正下方生成锚点（OCR 自动填标签），
     *   与既有锚点位置过近的跳过（防重复接受堆叠），按读序插入
     * - 独立内容行（调号/拍号/速度块）→ 整块合并为一条独立内容，不生成逐音锚点
     */
    acceptSelectedLines() {
      const pageIdx = this.currentPage;
      const created: JianpuAnchor[] = [];
      const createdMetas: JianpuMeta[] = [];
      let skipped = 0;
      const nearDup = (x: number, y: number): boolean =>
        this.doc.anchors.some(
          (a) =>
            a.page === pageIdx &&
            Math.abs(a.x - x) < 0.012 &&
            Math.abs(a.y - y) < 0.022,
        ) ||
        created.some(
          (c) => Math.abs(c.x - x) < 0.012 && Math.abs(c.y - y) < 0.022,
        );
      for (const li of this.selectedLines) {
        const line = this.detectedLines[li];
        if (!line) continue;
        if (line.kind === 'meta') {
          let x0 = 1;
          let y0 = 1;
          let x1 = 0;
          let y1 = 0;
          for (const t of line.tokens) {
            x0 = Math.min(x0, t.x0);
            y0 = Math.min(y0, t.y0);
            x1 = Math.max(x1, t.x1);
            y1 = Math.max(y1, t.y1);
          }
          // 与既有独立内容重叠的跳过
          if (
            this.doc.metas.some(
              (m) =>
                m.page === pageIdx &&
                Math.abs(m.x - x0) < 0.02 &&
                Math.abs(m.y - y0) < 0.02,
            )
          ) {
            skipped++;
            continue;
          }
          createdMetas.push({
            id: newId(),
            page: pageIdx,
            kind: 'other',
            text: '',
            x: clamp01(x0),
            y: clamp01(y0),
            w: clamp01(x1 - x0),
            h: clamp01(y1 - y0),
            source: 'auto',
          });
          continue;
        }
        for (const t of line.tokens) {
          // 只为数字符号落锚：小节线/延时线/孤立小点不生成锚点
          // 锚点 y = 数字符号垂直中心（图标圆环套在数字上，对齐数字位置）
          if (t.kind !== 'digit') continue;
          const nx = clamp01((t.x0 + t.x1) / 2);
          const ny = clamp01((t.y0 + t.y1) / 2);
          if (nearDup(nx, ny)) {
            skipped++;
            continue;
          }
          created.push(
            makeAnchor({
              page: pageIdx,
              line: li,
              label: t.label ?? '',
              x: nx,
              y: ny,
              source: 'auto',
            }),
          );
        }
      }
      if (!created.length && !createdMetas.length) {
        this.lastMessage = skipped
          ? `本次未新增（${skipped} 个位置已有锚点/独立内容，防堆叠跳过）`
          : '所选行没有数字符号';
        return;
      }
      if (created.length) insertAnchorsReadingOrder(this.doc, created);
      if (createdMetas.length) this.doc.metas.push(...createdMetas);
      // 同一识别行的锚点 y 一致化（取该行锚点 y 中位数），形成整齐的横向网格
      for (const li of this.selectedLines) {
        this.alignLineY(pageIdx, li);
      }
      this.doc.anchors = [...this.doc.anchors];
      this.doc.metas = [...this.doc.metas];
      const parts: string[] = [];
      const labeled = created.filter((a) => a.label).length;
      if (created.length) {
        parts.push(
          `已生成 ${created.length} 个锚点${labeled ? `（OCR 识别 ${labeled} 个标签）` : ''}`,
        );
      }
      if (createdMetas.length) {
        parts.push(`${createdMetas.length} 条独立内容（请在右侧标注类型与内容）`);
      }
      if (skipped) parts.push(`防堆叠跳过 ${skipped} 个已存在位置`);
      this.lastMessage = parts.join('；');
    },

    /** 清空当前页全部锚点（重新识别前用） */
    clearPageAnchors() {
      const before = this.doc.anchors.length;
      this.doc.anchors = this.doc.anchors.filter((a) => a.page !== this.currentPage);
      const removed = before - this.doc.anchors.length;
      this.selectedAnchorId = null;
      this.lastMessage = removed
        ? `已清空本页 ${removed} 个锚点`
        : '本页没有锚点';
    },

    /** 全文档去重：移除位置过近的重复锚点（保留序列靠前者） */
    removeDuplicateAnchors() {
      const kept: JianpuAnchor[] = [];
      let removed = 0;
      for (const a of this.doc.anchors) {
        const dup = kept.some(
          (k) =>
            k.page === a.page &&
            Math.abs(k.x - a.x) < 0.012 &&
            Math.abs(k.y - a.y) < 0.022,
        );
        if (dup) removed++;
        else kept.push(a);
      }
      if (!removed) {
        this.lastMessage = '未发现重复锚点';
        return;
      }
      this.doc.anchors = kept;
      this.selectedAnchorId = null;
      this.lastMessage = `已移除 ${removed} 个重复锚点（其后序号已重排）`;
    },

    selectMeta(id: string | null) {
      this.selectedMetaId = id;
      if (id) this.selectedAnchorId = null;
    },

    updateMeta(id: string, patch: Partial<Pick<JianpuMeta, 'kind' | 'text'>>) {
      const m = this.doc.metas.find((e) => e.id === id);
      if (!m) return;
      if (patch.kind !== undefined) m.kind = patch.kind as MetaKind;
      if (patch.text !== undefined) m.text = patch.text;
    },

    deleteMeta(id: string) {
      const i = this.doc.metas.findIndex((e) => e.id === id);
      if (i !== -1) this.doc.metas.splice(i, 1);
      this.doc.metas = [...this.doc.metas];
      if (this.selectedMetaId === id) this.selectedMetaId = null;
      this.lastMessage = '已删除独立内容';
    },

    clearDetection() {
      this.detectedLines = [];
      this.selectedLines = [];
    },

    setAddMode(on: boolean) {
      this.addMode = on;
      if (!on) this.pendingAfterId = null;
    },

    /** 指定「在某锚点之后插入」；下次画布点击在同页生效 */
    setPendingAfter(id: string) {
      this.pendingAfterId = id;
      this.addMode = true;
      const a = this.doc.anchors.find((e) => e.id === id);
      if (a && a.page !== this.currentPage) this.currentPage = a.page;
      this.selectedAnchorId = id;
      this.lastMessage = '请在画布上点击新锚点位置（将插入选中锚点之后）';
    },

    /** 画布点击落锚：优先指定位置（同页），否则按读序插入 */
    addAnchorAt(page: number, nx: number, ny: number) {
      const anchor = makeAnchor({
        page,
        line: -1,
        label: '',
        x: clamp01(nx),
        y: clamp01(ny),
        source: 'manual',
      });
      let placed = false;
      if (this.pendingAfterId) {
        const after = this.doc.anchors.find((e) => e.id === this.pendingAfterId);
        if (after && after.page === page) {
          placed = insertAnchorAfter(this.doc, this.pendingAfterId, anchor);
        }
      }
      if (!placed) insertAnchorsReadingOrder(this.doc, [anchor]);
      this.doc.anchors = [...this.doc.anchors];
      this.pendingAfterId = null;
      this.addMode = false;
      this.selectedAnchorId = anchor.id;
      this.lastMessage = `已插入锚点（第 ${this.doc.anchors.findIndex((e) => e.id === anchor.id) + 1} 位）`;
    },

    selectAnchor(id: string | null) {
      this.selectedAnchorId = id;
      if (id) this.selectedMetaId = null;
    },

    /** 该（页,识别行）锚点的规范 y：取中位数，抗个别偏移 */
    lineCanonicalY(page: number, line: number): number | null {
      if (line < 0) return null;
      const ys = this.doc.anchors
        .filter((a) => a.page === page && a.line === line)
        .map((a) => a.y)
        .sort((p, q) => p - q);
      return ys.length ? ys[ys.length >> 1] : null;
    },

    /** 同行锚点 y 一致性约束：全部对齐到该行中位 y */
    alignLineY(page: number, line: number) {
      const cy = this.lineCanonicalY(page, line);
      if (cy === null) return;
      for (const a of this.doc.anchors) {
        if (a.page === page && a.line === line) a.y = cy;
      }
    },

    updateAnchor(id: string, patch: Partial<Pick<JianpuAnchor, 'label' | 'x' | 'y' | 'line'>>) {
      const a = this.doc.anchors.find((e) => e.id === id);
      if (!a) return;
      if (patch.x !== undefined) a.x = clamp01(patch.x);
      if (patch.y !== undefined) {
        // 同行一致性：识别行锚点拖拽时 y 锁定到该行规范 y（x 自由微调）
        const cy = this.lineCanonicalY(a.page, a.line);
        a.y = cy ?? clamp01(patch.y);
      }
      if (patch.label !== undefined) a.label = patch.label;
      if (patch.line !== undefined) a.line = patch.line;
    },

    nudgeAnchor(id: string, dx: number, dy: number, step = 0.002) {
      const a = this.doc.anchors.find((e) => e.id === id);
      if (!a) return;
      a.x = clamp01(a.x + dx * step);
      if (a.line < 0) a.y = clamp01(a.y + dy * step);
    },

    deleteAnchor(id: string) {
      removeAnchor(this.doc, id);
      this.doc.anchors = [...this.doc.anchors];
      if (this.selectedAnchorId === id) this.selectedAnchorId = null;
      this.lastMessage = '已删除锚点（其后序号已重排）';
    },

    moveAnchorUp(id: string) {
      shiftAnchor(this.doc, id, -1);
      this.doc.anchors = [...this.doc.anchors];
    },

    moveAnchorDown(id: string) {
      shiftAnchor(this.doc, id, 1);
      this.doc.anchors = [...this.doc.anchors];
    },

    /** 行文本批量赋值：按序把空格分隔的音符文本依次填入该行锚点 */
    assignGroupText(page: number, line: number, text: string) {
      const tokens = text.trim().split(/[\s,，、]+/).filter(Boolean);
      const targets = this.doc.anchors.filter(
        (a) => a.page === page && a.line === line,
      );
      const n = Math.min(tokens.length, targets.length);
      for (let i = 0; i < n; i++) targets[i].label = tokens[i];
      this.doc.anchors = [...this.doc.anchors];
      this.lastMessage =
        tokens.length === targets.length
          ? `已赋值 ${n} 个锚点`
          : `已赋值 ${n} 个；文本 ${tokens.length} 个 / 锚点 ${targets.length} 个，数量不一致请核对`;
      return { assigned: n, tokens: tokens.length, targets: targets.length };
    },

    setZoom(z: number) {
      this.zoom = Math.min(4, Math.max(0.2, z));
    },

    gotoPage(i: number) {
      if (i < 0 || i >= this.doc.pages.length) return;
      this.currentPage = i;
      this.clearDetection();
    },

    newDoc() {
      this.doc = emptyDoc();
      this.currentPage = 0;
      this.selectedAnchorId = null;
      this.clearDetection();
      this.lastMessage = '已新建空白简谱文档';
    },

    /** 读序校验：锚点是否严格按 (page, y, x) 升序（用于提示乱序） */
    isReadingOrder(): boolean {
      for (let i = 1; i < this.doc.anchors.length; i++) {
        if (cmpReading(this.doc.anchors[i - 1], this.doc.anchors[i]) > 0) {
          return false;
        }
      }
      return true;
    },

    /** 持久化（视图里防抖调用） */
    persist() {
      saveDoc(this.doc);
    },
  },
});

// Vite HMR：store 模块变更时同步替换动作定义，
// 否则运行中的 store 实例会保留旧逻辑（如 y 锁定不生效）
if (import.meta.hot) {
  acceptHMRUpdate(useJianpuStore, import.meta.hot);
}

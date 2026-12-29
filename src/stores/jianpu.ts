/**
 * 简谱工作台状态：页面图片、锚点规范序列、识别结果、视图状态。
 * 持久化：锚点与页面元数据写 localStorage；图片 dataUrl 过大时自动剥离（needsImage 标记）。
 */
import { defineStore, acceptHMRUpdate } from 'pinia';
import {
  clamp01,
  cmpReadingDoc,
  colIndexOf,
  insertAnchorAfter,
  insertAnchorsReadingOrder,
  makeAnchor,
  newId,
  removeAnchor,
  rowIndexOf,
  shiftAnchor,
  type JianpuAnchor,
  type JianpuDoc,
  type JianpuMeta,
  type JianpuRowDomain,
  type MetaKind,
} from '@/domain/jianpu';
import { runDetect } from '@/domain/jianpuDetectClient';
import type { DetectResultLine } from '@/domain/jianpuDetect';

const LS_KEY = 'score-editor:jianpu:doc:v1';

function emptyDoc(): JianpuDoc {
  return { id: newId(), title: '未命名简谱', pages: [], anchors: [], domains: [], metas: [] };
}

/**
 * 迁移：补 domains 字段；旧锚点无 domainId —— 按 (page, line) 分组
 * 自动生成行域（包住锚点的虚线框）并指派，使旧数据立即获得二维索引与可编辑性。
 */
function migrateDoc(doc: JianpuDoc): JianpuDoc {
  if (!Array.isArray(doc.domains)) doc.domains = [];
  const byGroup = new Map<string, JianpuAnchor[]>();
  for (const a of doc.anchors) {
    if (a.domainId) continue;
    if (a.line >= 0) {
      const key = `${a.page}:${a.line}`;
      const list = byGroup.get(key) ?? [];
      list.push(a);
      byGroup.set(key, list);
    }
  }
  for (const [, list] of byGroup) {
    const xs = list.map((a) => a.x);
    const ys = list.map((a) => a.y).sort((p, q) => p - q);
    const cy = ys[ys.length >> 1];
    const dom: JianpuRowDomain = {
      id: newId(),
      page: list[0].page,
      x: clamp01(Math.min(...xs) - 0.02),
      y: clamp01(cy - 0.055),
      w: Math.max(0.05, Math.max(...xs) - Math.min(...xs) + 0.04),
      h: 0.11,
      baseAnchorId: null,
      source: 'auto',
    };
    doc.domains.push(dom);
    for (const a of list) a.domainId = dom.id;
    dom.baseAnchorId = [...list].sort((p, q) => p.x - q.x)[0].id;
    syncDomainY(doc, dom, dom.baseAnchorId);
  }
  return doc;
}

/** 域内所有锚点 y 对齐到指定基准锚点的 y（数据层纯函数） */
function syncDomainY(doc: JianpuDoc, dom: JianpuRowDomain, baseAnchorId: string): void {
  const base = doc.anchors.find((e) => e.id === baseAnchorId);
  if (!base) return;
  for (const a of doc.anchors) {
    if (a.domainId === dom.id) a.y = base.y;
  }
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
    return migrateDoc(doc);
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
    /** 画布编辑模式：无 / 新增锚点 / 删除锚点 / 新增行域 */
    editMode: 'none' as 'none' | 'addAnchor' | 'delAnchor' | 'addDomain',
    /** 当前选中的行域 id */
    selectedDomainId: null as string | null,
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
    domainCount(state): number {
      return state.doc.domains.length;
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
        // 为该谱行创建（或复用）行域：二维位置索引的「行」维度
        const digits = line.tokens.filter((t) => t.kind === 'digit');
        if (!digits.length) continue;
        const ys = digits.map((t) => (t.y0 + t.y1) / 2).sort((p, q) => p - q);
        const lineMidY = ys[ys.length >> 1];
        // 同页同来源的既有自动行域，中心 y 接近则复用（重复接受不重建）
        let dom = this.doc.domains.find(
          (d) =>
            d.page === pageIdx &&
            d.source === 'auto' &&
            Math.abs(d.y + d.h / 2 - lineMidY) < 0.045,
        );
        if (!dom) {
          const xs0 = Math.min(...digits.map((t) => t.x0));
          const xs1 = Math.max(...digits.map((t) => t.x1));
          dom = {
            id: newId(),
            page: pageIdx,
            x: clamp01(xs0 - 0.015),
            y: clamp01(lineMidY - 0.055),
            w: Math.max(0.05, xs1 - xs0 + 0.03),
            h: 0.11,
            baseAnchorId: null,
            source: 'auto',
          };
          this.doc.domains.push(dom);
        }
        for (const t of digits) {
          // 锚点 y = 数字符号垂直中心（图标圆环套在数字上，对齐数字位置）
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
              domainId: dom.id,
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
      // 新入域且无基准的行域：以最左锚点为基准锚点，域内 y 全部对齐
      for (const dom of this.doc.domains) {
        if (dom.baseAnchorId) continue;
        const members = this.doc.anchors
          .filter((a) => a.domainId === dom.id)
          .sort((p, q) => p.x - q.x);
        if (members.length) {
          dom.baseAnchorId = members[0].id;
          syncDomainY(this.doc, dom, dom.baseAnchorId);
        }
      }
      this.doc.anchors = [...this.doc.anchors];
      this.doc.metas = [...this.doc.metas];
      this.doc.domains = [...this.doc.domains];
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

    /** 清空当前页全部锚点与行域（重新识别前用） */
    clearPageAnchors() {
      const before = this.doc.anchors.length;
      this.doc.anchors = this.doc.anchors.filter((a) => a.page !== this.currentPage);
      this.doc.domains = this.doc.domains.filter((d) => d.page !== this.currentPage);
      const removed = before - this.doc.anchors.length;
      this.selectedAnchorId = null;
      this.selectedDomainId = null;
      this.lastMessage = removed
        ? `已清空本页 ${removed} 个锚点${this.doc.domains.length ? '' : '（含行域）'}`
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
      this.reassignBases();
      this.selectedAnchorId = null;
      this.lastMessage = `已移除 ${removed} 个重复锚点（其后序号已重排）`;
    },

    /** 无基准（或基准已失联）的行域：以域内最左锚点补位并同步 y */
    reassignBases() {
      for (const dom of this.doc.domains) {
        const members = this.doc.anchors
          .filter((a) => a.domainId === dom.id)
          .sort((p, q) => p.x - q.x);
        if (!members.length) continue;
        if (!dom.baseAnchorId || !members.some((a) => a.id === dom.baseAnchorId)) {
          dom.baseAnchorId = members[0].id;
        }
        syncDomainY(this.doc, dom, dom.baseAnchorId);
      }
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

    /** 编辑模式切换；离开新增锚点模式清除指定插入状态 */
    setEditMode(mode: 'none' | 'addAnchor' | 'delAnchor' | 'addDomain') {
      this.editMode = mode;
      if (mode !== 'addAnchor') this.pendingAfterId = null;
      if (mode === 'addDomain') this.selectedDomainId = null;
    },

    /** 指定「在某锚点之后插入」；下次画布点击在同页生效 */
    setPendingAfter(id: string) {
      this.pendingAfterId = id;
      this.editMode = 'addAnchor';
      const a = this.doc.anchors.find((e) => e.id === id);
      if (a && a.page !== this.currentPage) this.currentPage = a.page;
      this.selectedAnchorId = id;
      this.lastMessage = '请在画布上行域内点击新锚点位置（将插入选中锚点之后）';
    },

    /**
     * 画布点击落锚（新增锚点模式）：必须落在行域内。
     * 域有基准锚点 → 新锚点 y = 基准 y；空域首个锚点自动成为基准。
     * 指定插入（pendingAfterId）优先，否则按读序插入；域内列序自动重排。
     */
    addAnchorAt(page: number, nx: number, ny: number) {
      const x = clamp01(nx);
      const y = clamp01(ny);
      const dom = this.doc.domains.find(
        (d) =>
          d.page === page &&
          x >= d.x &&
          x <= d.x + d.w &&
          y >= d.y &&
          y <= d.y + d.h,
      );
      if (!dom) {
        this.lastMessage = '请在行域（虚线框）内点击添加锚点；空白区域可先「＋行域」';
        return;
      }
      const base = dom.baseAnchorId
        ? this.doc.anchors.find((e) => e.id === dom.baseAnchorId)
        : null;
      const anchor = makeAnchor({
        page,
        line: -1,
        domainId: dom.id,
        label: '',
        x,
        y: base ? base.y : y,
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
      if (!dom.baseAnchorId) {
        dom.baseAnchorId = anchor.id;
        this.lastMessage = '已插入锚点并设为该行域基准锚点';
      } else {
        this.lastMessage = `已插入锚点（行域 ${rowIndexOf(this.doc, dom.id)} · 列 ${colIndexOf(this.doc, anchor.id)}）`;
      }
      this.pendingAfterId = null;
      this.editMode = 'none';
      this.selectedAnchorId = anchor.id;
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
      if (patch.x !== undefined) {
        let x = clamp01(patch.x);
        // 行域约束：x 锁在域内（留 0.6% 边距），不允许拖出虚线框
        const dom = a.domainId
          ? this.doc.domains.find((d) => d.id === a.domainId)
          : null;
        if (dom) {
          const m = 0.006;
          const lo = Math.min(dom.x + m, dom.x + dom.w - m);
          const hi = Math.max(dom.x + m, dom.x + dom.w - m);
          x = Math.min(Math.max(x, lo), hi);
        }
        a.x = x;
      }
      if (patch.y !== undefined) {
        const dom = a.domainId
          ? this.doc.domains.find((d) => d.id === a.domainId)
          : null;
        if (dom?.baseAnchorId === a.id) {
          // 拖的是基准锚点：域内所有锚点 y 跟随
          a.y = clamp01(patch.y);
          syncDomainY(this.doc, dom, a.id);
        } else if (dom?.baseAnchorId) {
          const base = this.doc.anchors.find((e) => e.id === dom.baseAnchorId);
          if (base) a.y = base.y; // 域内非基准锚点 y 锁定到基准
          else a.y = clamp01(patch.y);
        } else {
          a.y = clamp01(patch.y); // 未入域/无基准：y 自由
        }
      }
      if (patch.label !== undefined) a.label = patch.label;
      if (patch.line !== undefined) a.line = patch.line;
    },

    nudgeAnchor(id: string, dx: number, dy: number, step = 0.002) {
      const a = this.doc.anchors.find((e) => e.id === id);
      if (!a) return;
      a.x = clamp01(a.x + dx * step);
      const dom = a.domainId
        ? this.doc.domains.find((d) => d.id === a.domainId)
        : null;
      const yLocked = dom != null && dom.baseAnchorId != null && dom.baseAnchorId !== a.id;
      if (!yLocked && dy !== 0) {
        this.updateAnchor(id, { y: a.y + dy * step });
      }
    },

    deleteAnchor(id: string) {
      removeAnchor(this.doc, id);
      this.doc.anchors = [...this.doc.anchors];
      // 基准锚点被删：域内最左锚点补位并同步 y
      this.reassignBases();
      if (this.selectedAnchorId === id) this.selectedAnchorId = null;
      this.lastMessage = '已删除锚点（域内列序自动重排）';
    },

    // ---- 行域 ----

    /** 新增行域：以点击点为中心创建默认大小虚线框，进入可拖动/拉伸状态 */
    addDomainAt(page: number, nx: number, ny: number) {
      const x = clamp01(nx);
      const y = clamp01(ny);
      const w = 0.4;
      const h = 0.11;
      const dom: JianpuRowDomain = {
        id: newId(),
        page,
        x: clamp01(x - w / 2),
        y: clamp01(y - h / 2),
        w,
        h,
        baseAnchorId: null,
        source: 'manual',
      };
      this.doc.domains.push(dom);
      this.doc.domains = [...this.doc.domains];
      this.selectedDomainId = dom.id;
      this.editMode = 'none';
      this.lastMessage = '已新建行域：拖动虚线框移动，拖四边调大小；切换「＋锚点」在域内添加锚点';
    },

    updateDomainRect(
      id: string,
      patch: Partial<Pick<JianpuRowDomain, 'x' | 'y' | 'w' | 'h'>>,
    ) {
      const d = this.doc.domains.find((e) => e.id === id);
      if (!d) return;
      if (patch.x !== undefined) d.x = clamp01(patch.x);
      if (patch.y !== undefined) d.y = clamp01(patch.y);
      if (patch.w !== undefined) d.w = Math.max(0.02, Math.min(patch.w, 1 - d.x));
      if (patch.h !== undefined) d.h = Math.max(0.02, Math.min(patch.h, 1 - d.y));
    },

    deleteDomain(id: string) {
      const dom = this.doc.domains.find((e) => e.id === id);
      if (!dom) return;
      const n = this.doc.anchors.filter((a) => a.domainId === id).length;
      this.doc.anchors = this.doc.anchors.filter((a) => a.domainId !== id);
      this.doc.domains = this.doc.domains.filter((d) => d.id !== id);
      if (this.selectedDomainId === id) this.selectedDomainId = null;
      if (this.selectedAnchorId && n) {
        const still = this.doc.anchors.some((a) => a.id === this.selectedAnchorId);
        if (!still) this.selectedAnchorId = null;
      }
      this.lastMessage = `已删除行域${n ? `（含其锚点 ${n} 个）` : ''}（行序自动重排）`;
    },

    selectDomain(id: string | null) {
      this.selectedDomainId = id;
      if (id) {
        this.selectedAnchorId = null;
        this.selectedMetaId = null;
      }
    },

    /** 设置基准锚点：域内所有锚点 y 对齐到它的 y */
    setDomainBase(anchorId: string) {
      const a = this.doc.anchors.find((e) => e.id === anchorId);
      const dom = a?.domainId
        ? this.doc.domains.find((d) => d.id === a.domainId)
        : null;
      if (!a || !dom) {
        this.lastMessage = '该锚点不在行域内，无法设为基准';
        return;
      }
      dom.baseAnchorId = a.id;
      syncDomainY(this.doc, dom, a.id);
      this.doc.anchors = [...this.doc.anchors];
      this.lastMessage = `已设为行域 ${rowIndexOf(this.doc, dom.id)} 的基准锚点（域内所有锚点 y 已对齐）`;
    },

    /** 行域内锚点 y 一致化：有基准对齐基准，无基准取中位数 */
    alignDomainY(domainId: string) {
      const dom = this.doc.domains.find((d) => d.id === domainId);
      if (!dom) return;
      if (dom.baseAnchorId) {
        syncDomainY(this.doc, dom, dom.baseAnchorId);
        return;
      }
      const members = this.doc.anchors.filter((a) => a.domainId === domainId);
      if (!members.length) return;
      const ys = members.map((a) => a.y).sort((p, q) => p - q);
      const cy = ys[ys.length >> 1];
      for (const a of members) a.y = cy;
    },

    moveAnchorUp(id: string) {
      shiftAnchor(this.doc, id, -1);
      this.doc.anchors = [...this.doc.anchors];
    },

    moveAnchorDown(id: string) {
      shiftAnchor(this.doc, id, 1);
      this.doc.anchors = [...this.doc.anchors];
    },

    /** 行文本批量赋值（遗留：按识别行分组） */
    assignGroupText(page: number, line: number, text: string) {
      const targets = this.doc.anchors
        .filter((a) => a.page === page && a.line === line && !a.domainId)
        .sort((p, q) => p.x - q.x);
      return this.fillTexts(targets, text, '该行');
    },

    /** 行域文本批量赋值：按域内 x 序依次填入音符文本 */
    assignDomainText(domainId: string, text: string) {
      const targets = this.doc.anchors
        .filter((a) => a.domainId === domainId)
        .sort((p, q) => p.x - q.x);
      return this.fillTexts(targets, text, '该行域');
    },

    fillTexts(targets: JianpuAnchor[], text: string, scope: string) {
      const tokens = text.trim().split(/[\s,，、]+/).filter(Boolean);
      const n = Math.min(tokens.length, targets.length);
      for (let i = 0; i < n; i++) targets[i].label = tokens[i];
      this.doc.anchors = [...this.doc.anchors];
      this.lastMessage =
        tokens.length === targets.length
          ? `已赋值 ${n} 个锚点`
          : `已赋值 ${n} 个；文本 ${tokens.length} 个 / ${scope}锚点 ${targets.length} 个，数量不一致请核对`;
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
      this.selectedDomainId = null;
      this.editMode = 'none';
      this.clearDetection();
      this.lastMessage = '已新建空白简谱文档';
    },

    /** 读序校验：锚点数组是否严格按读序升序（页→行域→域内 x） */
    isReadingOrder(): boolean {
      for (let i = 1; i < this.doc.anchors.length; i++) {
        if (cmpReadingDoc(this.doc, this.doc.anchors[i - 1], this.doc.anchors[i]) > 0) {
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

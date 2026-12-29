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

/**
 * 行域几何常量与域几何/重叠判定已下沉到锚点编辑模块
 * （features/anchorEditor/geometry.ts，IB-20261229-029），
 * 此处按名导入，store 仅做状态绑定与消息拼装（UI 与功能解耦）。
 */
import {
  ANCHOR_Y_OFFSET,
  DOMAIN_ANCHOR_BAND,
  DOMAIN_DIGIT_BAND,
  DOMAIN_MIN_SIZE,
  clampRectToGaps,
  domainHorizontalBounds,
  domainRectFrom,
  domainsOverlap,
  iconHalfNorm,
  mergeOverlappingDomainsDoc,
  placeAnchorInDomain,
  syncDomainY,
} from '@/features/anchorEditor';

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
    // 由锚点点位反推：向上覆盖数字字形，向下容锚点占用带
    const x0 = Math.min(...xs);
    const dom: JianpuRowDomain = {
      id: newId(),
      page: list[0].page,
      x: clamp01(x0),
      y: clamp01(cy - DOMAIN_DIGIT_BAND),
      w: Math.max(DOMAIN_MIN_SIZE, Math.min(Math.max(...xs) - x0, 1 - clamp01(x0))),
      h: DOMAIN_DIGIT_BAND + DOMAIN_ANCHOR_BAND,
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
    /** 工作模式（互斥）：浏览 / 锚点编辑 / 行域编辑——只有对应模式才能选/编对应对象 */
    mode: 'none' as 'none' | 'anchor' | 'domain',
    /** 锚点模式子工具 */
    anchorTool: 'select' as 'select' | 'add' | 'del',
    /** 行域模式子工具 */
    domainTool: 'select' as 'select' | 'add',
    /** 当前选中的行域 id */
    selectedDomainId: null as string | null,
    /** 画布覆盖层：是否显示音符锚点（独立内容始终显示） */
    showAnchors: true,
    /** 当前选中的独立内容 id */
    selectedMetaId: null as string | null,
    /** 指定插入位置：在哪个锚点之后插入（下次画布点击生效，限同页） */
    pendingAfterId: null as string | null,
    /** 最近一次域内识别新建的锚点 id 序列（画布打字机动画按此调速） */
    recallBatch: [] as string[],
    /** 网格编辑开关（分组级，IB-20261229-029 下沉到分组头）：
     *  key = domainId 或 `raw-{page}:{line}`（与面板分组 key 同口径），
     *  开启后该组点击单元直接改值、方向键切换选中（级联不跨页） */
    editGroups: (() => {
      try {
        const raw = localStorage.getItem('score-editor:al-edit-groups');
        return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
      } catch {
        return {};
      }
    })(),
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
    /** 选中锚点所在分组是否处于编辑态（方向键分流：编辑切换选中 / 否则微调） */
    groupEditActive(state): boolean {
      if (!state.selectedAnchorId) return false;
      const a = state.doc.anchors.find((e) => e.id === state.selectedAnchorId);
      if (!a) return false;
      const key = a.domainId ?? `raw-${a.page}:${a.line}`;
      return !!state.editGroups[key];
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
          // 行域 = 识别行符号外接框 ∪ 本行锚点图标外接范围（域几何统一口径）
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
          const pts = digits.map((t) => ({
            x: clamp01((t.x0 + t.x1) / 2),
            y: clamp01(t.y1 + ANCHOR_Y_OFFSET),
          }));
          const pg = this.doc.pages[pageIdx];
          dom = {
            id: newId(),
            page: pageIdx,
            ...domainRectFrom(pg, this.zoom, { x0, y0, x1, y1 }, pts),
            baseAnchorId: null,
            source: 'auto',
          };
          this.doc.domains.push(dom);
        }
        for (const t of digits) {
          // 锚点挂在数字下方：x=数字水平中心，y=数字底缘下方 ANCHOR_Y_OFFSET
          // （图标圆环不覆盖字符，落在行域的锚点占用带内）
          const nx = clamp01((t.x0 + t.x1) / 2);
          const ny = clamp01(t.y1 + ANCHOR_Y_OFFSET);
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

    /**
     * 工作模式切换（互斥）：切换即清空两类选中与子工具/指定插入状态，
     * 保证「锚点与行域不会同时选中」（IB-20261229-015 ③）。
     */
    setMode(mode: 'none' | 'anchor' | 'domain') {
      this.mode = mode;
      this.anchorTool = 'select';
      this.domainTool = 'select';
      this.pendingAfterId = null;
      this.selectedAnchorId = null;
      this.selectedDomainId = null;
    },

    setAnchorTool(t: 'select' | 'add' | 'del') {
      this.anchorTool = t;
      if (t !== 'select') this.selectedAnchorId = null;
    },

    setDomainTool(t: 'select' | 'add') {
      this.domainTool = t;
      if (t === 'add') this.selectedDomainId = null;
    },

    /** 指定「在某锚点之后插入」；下次画布点击在同页生效（自动进入锚点模式） */
    setPendingAfter(id: string) {
      this.pendingAfterId = id;
      this.mode = 'anchor';
      this.anchorTool = 'add';
      this.domainTool = 'select';
      this.selectedDomainId = null;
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
      // 门禁：只有锚点模式的「＋锚点」工具可落锚
      if (this.mode !== 'anchor' || this.anchorTool !== 'add') return;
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
      // 落位规则委托锚点编辑模块（features/anchorEditor/placement）：
      // 域边界（图标半宽边距）+ 前后锚点区间（左闭右开，端点重合收敛中点）
      const placement = placeAnchorInDomain({
        clickX: x,
        y: base ? base.y : y,
        dom,
        members: this.doc.anchors.filter((a) => a.domainId === dom.id),
        pageW: this.doc.pages[page]?.width,
        zoom: this.zoom,
      });
      const anchor = makeAnchor({
        page,
        line: -1,
        domainId: dom.id,
        label: '',
        x: placement.x,
        y: placement.y,
        source: 'manual',
      });
      let placed = false;
      if (this.pendingAfterId) {
        const after = this.doc.anchors.find((e) => e.id === this.pendingAfterId);
        if (after && after.page === page) {
          placed = insertAnchorAfter(this.doc, this.pendingAfterId, anchor);
        }
      }
      // 显式插入位缺省时按左邻续排：序列与 x 严格同序（左闭右开区间）
      if (!placed && placement.prevId) {
        placed = insertAnchorAfter(this.doc, placement.prevId, anchor);
      }
      if (!placed) insertAnchorsReadingOrder(this.doc, [anchor]);
      this.doc.anchors = [...this.doc.anchors];
      if (!dom.baseAnchorId) {
        dom.baseAnchorId = anchor.id;
        this.lastMessage = '已插入锚点并设为该行域基准锚点';
      } else {
        this.lastMessage = `已插入锚点（行域 ${rowIndexOf(this.doc, dom.id)} · 列 ${colIndexOf(this.doc, anchor.id)}）${placement.adjusted ? '；落位已按前后锚点动态修正' : ''}`;
      }
      this.pendingAfterId = null;
      // 工具保持「＋锚点」粘滞：可连续点击落锚（Esc 或点工具切换退出）
      this.selectedAnchorId = anchor.id;
    },

    selectAnchor(id: string | null) {
      this.selectedAnchorId = id;
      if (id) this.selectedMetaId = null;
    },

    /** 锚点所在分组 key（与面板分组口径一致：行域 id 或 raw-{page}:{line}） */
    groupKeyOf(anchorId: string): string | null {
      const a = this.doc.anchors.find((e) => e.id === anchorId);
      return a ? (a.domainId ?? `raw-${a.page}:${a.line}`) : null;
    },

    isGroupEditing(key: string | null | undefined): boolean {
      return !!key && !!this.editGroups[key];
    },

    /** 分组头编辑开关切换（整组记忆到 localStorage） */
    toggleGroupEdit(key: string, on: boolean) {
      if (on) this.editGroups[key] = true;
      else delete this.editGroups[key];
      this.editGroups = { ...this.editGroups };
      try {
        localStorage.setItem('score-editor:al-edit-groups', JSON.stringify(this.editGroups));
      } catch { /* 忽略 */ }
    },

    /**
     * 编辑开关下方向键选中切换（选中即双向级联：面板网格与画布互跳定位）：
     * 水平 = 序列前/后一位；垂直 = 跨行域级联——优先跳到相邻行域同列锚点，
     * 无同列取该域边缘锚点；未入域按组内相对位置。跨页自动翻页。
     */
    selectAnchorStep(h: -1 | 1, vertical = false) {
      const list = this.doc.anchors;
      const curIdx = list.findIndex((a) => a.id === this.selectedAnchorId);
      if (curIdx < 0) return;
      const cur = list[curIdx];
      if (!vertical) {
        const to = list[curIdx + h];
        if (!to) return;
        if (to.page !== this.currentPage) this.gotoPage(to.page);
        this.selectAnchor(to.id);
        return;
      }
      const key = (x: JianpuAnchor) => x.domainId ?? `raw-${x.page}:${x.line}`;
      const groups: JianpuAnchor[][] = [];
      for (const a of list) {
        const g = groups[groups.length - 1];
        if (!g || key(g[0]) !== key(a)) groups.push([a]);
        else g.push(a);
      }
      const gi = groups.findIndex((g) => g.some((a) => a.id === cur.id));
      const tg = groups[gi + h];
      if (!tg) return;
      const col = colIndexOf(this.doc, cur.id);
      let target: JianpuAnchor | undefined;
      if (col >= 0) {
        target =
          tg.find((a) => colIndexOf(this.doc, a.id) === col) ??
          (h > 0 ? tg[tg.length - 1] : tg[0]);
      } else {
        target = tg[Math.min(gi >= 0 ? groups[gi].indexOf(cur) : 0, tg.length - 1)];
      }
      if (!target) return;
      // 级联不跨页（IB-20261229-029 ①）：垂直级达当前页末组即止，不翻页
      if (vertical && target.page !== this.currentPage) return;
      if (target.page !== this.currentPage) this.gotoPage(target.page);
      this.selectAnchor(target.id);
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
        // 行域约束：x 锁在域内，边距=锚点图标半宽（归一化）——图标不戳出左右边框
        const dom = a.domainId
          ? this.doc.domains.find((d) => d.id === a.domainId)
          : null;
        if (dom) {
          // 域内水平边界（图标半宽归一化边距）委托锚点编辑模块，与拖拽/落锚同口径
          const { lo, hi } = domainHorizontalBounds(dom, this.doc.pages[a.page]?.width, this.zoom);
          x = Math.min(Math.max(x, lo), hi);
        }
        a.x = x;
      }
      if (patch.y !== undefined) {
        const dom = a.domainId
          ? this.doc.domains.find((d) => d.id === a.domainId)
          : null;
        if (dom?.baseAnchorId === a.id) {
          // 拖的是基准锚点：域内所有锚点 y 跟随，域下边框随基准下移/上移
          a.y = clamp01(patch.y);
          syncDomainY(this.doc, dom, a.id);
          const pv = iconHalfNorm(this.doc.pages[a.page]?.height, this.zoom);
          const bottom = clamp01(a.y + pv);
          dom.h = Math.max(0.02, Math.min(bottom - dom.y, 1 - dom.y));
          this.doc.domains = [...this.doc.domains];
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
      // x/y 均走 updateAnchor：域内钳制（含图标半宽边距）与基准 y 锁定统一生效
      if (dx !== 0) this.updateAnchor(id, { x: a.x + dx * step });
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

    /**
     * 新增行域（拖拽绘制的矩形）：仅域模式「＋行域」工具。
     * 工具保持粘滞——松手创建后仍可继续拖拽绘制下一个。
     */
    addDomainRect(page: number, nx: number, ny: number, nw: number, nh: number) {
      if (this.mode !== 'domain' || this.domainTool !== 'add') return;
      const dx = clamp01(nx);
      const dy = clamp01(ny);
      const dom: JianpuRowDomain = {
        id: newId(),
        page,
        x: dx,
        y: dy,
        w: Math.max(0.02, Math.min(nw, 1 - dx)),
        h: Math.max(0.02, Math.min(nh, 1 - dy)),
        baseAnchorId: null,
        source: 'manual',
      };
      // 行域不可叠加：与同页既有域相交即拒绝创建
      const clash = this.doc.domains.find(
        (o) => o.page === page && domainsOverlap(dom, o),
      );
      if (clash) {
        this.lastMessage = `行域不可叠加：与行域 ${rowIndexOf(this.doc, clash.id)} 重叠，未创建`;
        return;
      }
      this.doc.domains.push(dom);
      this.doc.domains = [...this.doc.domains];
      this.selectedDomainId = dom.id;
      this.lastMessage = '已新建行域：可继续拖拽绘制下一个；拖动虚线框移动、四角把手拉伸；「＋锚点」可在域内落锚';
    },

    updateDomainRect(
      id: string,
      patch: Partial<Pick<JianpuRowDomain, 'x' | 'y' | 'w' | 'h'>>,
    ) {
      const d = this.doc.domains.find((e) => e.id === id);
      if (!d) return;
      const old = { x: d.x, y: d.y, w: d.w, h: d.h };
      if (patch.x !== undefined) d.x = clamp01(patch.x);
      if (patch.y !== undefined) d.y = clamp01(patch.y);
      if (patch.w !== undefined) d.w = Math.max(0.02, Math.min(patch.w, 1 - d.x));
      if (patch.h !== undefined) d.h = Math.max(0.02, Math.min(patch.h, 1 - d.y));
      // 行域不可叠加：拖动/拉伸后与同页其他域相交 → 回退到旧矩形
      const clash = this.doc.domains.find(
        (o) => o.id !== id && o.page === d.page && domainsOverlap(d, o),
      );
      if (clash) {
        Object.assign(d, old);
        this.lastMessage = `行域不可叠加：与行域 ${rowIndexOf(this.doc, clash.id)} 重叠，已回退`;
        return;
      }
      // 锚点跟随域位置：成员按旧矩形内的相对位置重映射到新矩形，
      // 保证拖动/拉伸行域时域与锚点不分离（ IB-20261229-012 ③）
      const members = this.doc.anchors.filter((a) => a.domainId === id);
      if (members.length) {
        const m = iconHalfNorm(this.doc.pages[d.page]?.width, this.zoom) + 0.001;
        const mapX = (x: number): number => {
          const rel = old.w > 0 ? (x - old.x) / old.w : 0;
          return Math.min(
            Math.max(d.x + m, clamp01(d.x + rel * d.w)),
            d.x + d.w - m,
          );
        };
        const mapY = (y: number): number => {
          const rel = old.h > 0 ? (y - old.y) / old.h : 0.5;
          return clamp01(d.y + rel * d.h);
        };
        for (const a of members) {
          a.x = mapX(a.x);
          a.y = mapY(a.y);
        }
        // 有基准：全域 y 归一到基准（保持基准锚点 y 语义）；无基准保留等比重映射
        if (d.baseAnchorId) syncDomainY(this.doc, d, d.baseAnchorId);
        this.doc.anchors = [...this.doc.anchors];
      }
    },

    /** 域对齐锚点：按成员锚点外接范围重算域框（收纳既有域/锚点分离数据） */
    fitDomainToAnchors(id: string) {
      const d = this.doc.domains.find((e) => e.id === id);
      if (!d) return;
      const members = this.doc.anchors.filter((a) => a.domainId === id);
      if (!members.length) {
        this.lastMessage = '该行域没有锚点，无法对齐';
        return;
      }
      const xs = members.map((a) => a.x);
      const ys = members.map((a) => a.y).sort((p, q) => p - q);
      const cy = ys[ys.length >> 1];
      // 域 = 锚点图标外接范围 ∪ 识别字形近似区（锚点上方 DOMAIN_DIGIT_BAND）
      Object.assign(
        d,
        domainRectFrom(
          this.doc.pages[d.page],
          this.zoom,
          {
            x0: Math.min(...xs),
            y0: clamp01(cy - DOMAIN_DIGIT_BAND),
            x1: Math.max(...xs),
            y1: cy,
          },
          members,
        ),
      );
      this.alignDomainY(id);
      this.doc.domains = [...this.doc.domains];
      this.lastMessage = `行域已对齐 ${members.length} 个锚点`;
    },

    /**
     * 域内识别：对域框裁剪区域重跑版面分析（拉伸域框 = 扩充识别区域，
     * 用于修复整页识别对某一行的截断/误并）。
     * 直接对小图跑检测会失效——Otsu 阈值、分栏间隙（minGutter=max(20,w*3%)、
     * minRegion=w*12%）、逐带宽高中位数等启发式都按「当前图尺寸」取相对值，
     * 裁剪图远小于整页时音符间隙被误判成栏、小点/延时线被误判成数字。
     * 因此把裁剪块回填到整页尺寸的背景画布（背景色取裁剪块边界中位灰），
     * 在整页语境下跑检测：阈值行为与整页识别一致，token 坐标即页面归一化坐标。
     * 已有锚点的域可重复识别：位置过近的既有锚点不重建（防堆叠），标签为空时回填。
     */
    async recognizeDomain(domainId: string) {
      const d = this.doc.domains.find((e) => e.id === domainId);
      if (!d) return;
      const page = this.doc.pages[d.page];
      if (!page?.dataUrl) {
        this.lastMessage = '该域所在页图片未加载，请先「导入图片」回填';
        return;
      }
      this.detecting = true;
      try {
        const img = await loadImage(page.dataUrl);
        const scale = Math.min(1, 2200 / img.naturalWidth);
        const cw = Math.max(1, Math.round(img.naturalWidth * scale));
        const ch = Math.max(1, Math.round(img.naturalHeight * scale));
        // 裁剪矩形（页面画布像素，越界收敛到页内）
        const sx = Math.round(clamp01(d.x) * cw);
        const sy = Math.round(clamp01(d.y) * ch);
        const sw = Math.max(8, Math.min(cw - sx, Math.round(d.w * cw)));
        const sh = Math.max(8, Math.min(ch - sy, Math.round(d.h * ch)));
        // 裁剪块（源图按整页识别同一比例取像素）
        const crop = document.createElement('canvas');
        crop.width = sw;
        crop.height = sh;
        const cctx = crop.getContext('2d', { willReadFrequently: true });
        if (!cctx) throw new Error('Canvas 不可用');
        cctx.drawImage(
          img,
          sx / scale,
          sy / scale,
          sw / scale,
          sh / scale,
          0,
          0,
          sw,
          sh,
        );
        // 背景色：裁剪块边界环的中位灰（印刷谱白底、深色照片底同样适用）
        const cd = cctx.getImageData(0, 0, sw, sh).data;
        const ring: number[] = [];
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            if (x > 1 && x < sw - 3 && y > 1 && y < sh - 3) continue;
            const j = (y * sw + x) * 4;
            ring.push(((cd[j] * 299 + cd[j + 1] * 587 + cd[j + 2] * 114) / 1000) | 0);
          }
        }
        ring.sort((a, b) => a - b);
        const bg = ring.length ? ring[ring.length >> 1] : 255;
        // 整页尺寸画布：背景填充 + 裁剪块回填原相对位置 → 整页语境跑检测
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 不可用');
        ctx.fillStyle = `rgb(${bg},${bg},${bg})`;
        ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(crop, sx, sy);
        const lines = await runDetect(ctx.getImageData(0, 0, cw, ch));
        // token 坐标即页面归一化坐标：中心落在域框内的数字 token 入选
        const wx0 = clamp01(d.x);
        const wy0 = clamp01(d.y);
        const wx1 = clamp01(d.x + d.w);
        const wy1 = clamp01(d.y + d.h);
        const pick = (l: DetectResultLine) =>
          l.tokens.filter((t) => {
            if (t.kind !== 'digit') return false;
            const cx = (t.x0 + t.x1) / 2;
            const cy = (t.y0 + t.y1) / 2;
            return cx >= wx0 && cx <= wx1 && cy >= wy0 && cy <= wy1;
          });
        // 候选 = 窗口内含数字的行，排除调号/拍号等 meta 块。
        // 注意不能按 kind==='note' 过滤：窗口只罩住半行时数字 < 6，
        // 整页的谱行启发式（digitCount≥6）判不成 note，但行本身是谱行。
        const candidates = lines
          .filter((l) => l.kind !== 'meta')
          .map((l) => ({ line: l, digits: pick(l) }))
          .filter((p) => p.digits.length);
        // 最佳行 = 窗口内数字最多的行（note 行优先）。窗口竖向可能罩住多行
        // （数字行 + 歌词/文本行），锚点只从最佳行生成——逐行 flatMap 会在
        // 每行各建一排锚点（重复排），bbox 也被下方行拉低（域底边远离锚点）
        let best: (typeof candidates)[number] | null = null;
        for (const p of candidates) {
          const better =
            !best ||
            (p.line.kind === 'note' && best.line.kind !== 'note') ||
            (p.line.kind === best.line.kind && p.digits.length > best.digits.length);
          if (better) best = p;
        }
        const digits = best
          ? best.digits.map((t) => ({
              x: clamp01((t.x0 + t.x1) / 2),
              y: clamp01(t.y1 + ANCHOR_Y_OFFSET),
              label: t.label ?? '',
            }))
          : [];
        // 消除原始数据影响：清除本域全部既有锚点（含基准锚点），以及识别
        // 窗口范围内的其他域/游离锚点（窗口竖向罩多行时其残留锚点即重复项，
        // 含下延带——锚点挂在数字底缘下方，可能略低于窗口底缘）
        const removed = this.doc.anchors.filter((a) => a.domainId === domainId).length;
        this.doc.anchors = this.doc.anchors.filter((a) => a.domainId !== domainId);
        d.baseAnchorId = null;
        const hangBand = iconHalfNorm(page?.height, this.zoom) * 2 + 0.02;
        const staleSet = new Set(
          this.doc.anchors.filter(
            (a) =>
              a.page === d.page &&
              a.x >= wx0 - 0.005 &&
              a.x <= wx1 + 0.005 &&
              a.y >= wy0 &&
              a.y <= wy1 + hangBand,
          ),
        );
        const staleRemoved = staleSet.size;
        if (staleSet.size) {
          this.doc.anchors = this.doc.anchors.filter((a) => !staleSet.has(a));
        }
        let domainClashNote = '';
        if (best) {
          let bx0 = 1;
          let by0 = 1;
          let bx1 = 0;
          let by1 = 0;
          for (const t of best.line.tokens) {
            bx0 = Math.min(bx0, t.x0);
            by0 = Math.min(by0, t.y0);
            bx1 = Math.max(bx1, t.x1);
            by1 = Math.max(by1, t.y1);
          }
          // 域 = 最佳行识别区域 ∪ 新锚点图标外接范围（图标半高 8px 贴齐外缘）；
          // 行域不可叠加：避让规则委托锚点编辑模块（clampRectToGaps）——
          // 重算框与同页其他域相交时水平钳到最近空隙，钳不进则保留原框
          const rect = domainRectFrom(
            page,
            this.zoom,
            { x0: bx0, y0: by0, x1: bx1, y1: by1 },
            digits,
          );
          const fixed = clampRectToGaps(rect, this.doc.domains, d.page, domainId);
          if (fixed) {
            if (
              Math.abs(fixed.x - rect.x) > 1e-9 ||
              Math.abs(fixed.w - rect.w) > 1e-9
            ) {
              domainClashNote = '域框已避让相邻行域';
            }
            Object.assign(d, fixed);
          } else {
            domainClashNote = '域框与相邻行域冲突，保持原状'; // 避让空间不足，保留原框
          }
          this.doc.domains = [...this.doc.domains];
        }
        // 页级去重保留：仅防窗口边缘外极近的残留锚点（窗口内已清空）
        const pageAnchorList = this.doc.anchors.filter((a) => a.page === d.page);
        const created: JianpuAnchor[] = [];
        let skipped = 0;
        for (const g of digits) {
          const near = pageAnchorList.find(
            (a) => Math.abs(a.x - g.x) < 0.012 && Math.abs(a.y - g.y) < 0.022,
          );
          if (near) {
            skipped++;
            continue;
          }
          created.push(
            makeAnchor({
              page: d.page,
              line: -1,
              domainId,
              label: g.label,
              x: g.x,
              y: g.y,
              source: 'auto',
            }),
          );
        }
        if (created.length) insertAnchorsReadingOrder(this.doc, created);
        // 打字机动画序列：画布按锚点数量调速依次显现
        this.recallBatch = created.map((a) => a.id);
        // 基准已随清除置空：以最左成员补位基准并同步域内 y
        if (digits.length) this.reassignBases();
        this.doc.anchors = [...this.doc.anchors];
        if (!digits.length) {
          this.lastMessage =
            removed || staleRemoved
              ? `已清除锚点 ${removed + staleRemoved} 个；域内未识别到音符，可重新拉伸域框再识别`
              : '域内未识别到音符（域框保持不变）';
          return;
        }
        const parts = [`识别到 ${digits.length} 个音符`];
        if (removed) parts.push(`清除原锚点 ${removed}`);
        if (staleRemoved) parts.push(`清除重复项 ${staleRemoved}`);
        if (created.length) parts.push(`新增锚点 ${created.length}`);
        if (skipped) parts.push(`${skipped} 个与其他域重叠未建`);
        if (domainClashNote) parts.push(domainClashNote);
        if (best && !domainClashNote) parts.push('域框已按识别结果重算');
        this.lastMessage = parts.join('；');
      } catch (err) {
        this.lastMessage = err instanceof Error ? err.message : '域内识别失败';
      } finally {
        this.detecting = false;
      }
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

    /** 合并重叠行域（行域不可叠加）：级联合并规则委托锚点编辑模块
     *  （domainRules.mergeOverlappingDomainsDoc）——保留锚点较多一方，
     *  成员并入、域取并集、基准继承；store 只处理选中态重定向与基准对齐 */
    mergeOverlappingDomains() {
      const selId = this.selectedDomainId;
      const { merged, movedAnchors, redirect } = mergeOverlappingDomainsDoc(this.doc);
      if (selId && redirect[selId]) this.selectedDomainId = redirect[selId];
      if (!merged) {
        this.lastMessage = '未发现重叠行域';
        return;
      }
      for (const d of this.doc.domains) {
        if (!d.baseAnchorId) this.reassignBases();
        else this.alignDomainY(d.id);
      }
      this.doc.domains = [...this.doc.domains];
      this.doc.anchors = [...this.doc.anchors];
      this.lastMessage = `已合并重叠行域 ${merged} 处（并入锚点 ${movedAnchors} 个，行序自动重排）`;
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
      this.mode = 'none';
      this.anchorTool = 'select';
      this.domainTool = 'select';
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

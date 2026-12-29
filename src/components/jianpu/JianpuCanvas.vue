<script setup lang="ts">
/**
 * 简谱画布：页面图片 + 识别预览框 + 行域虚线框 + 锚点覆盖层。
 * 工作模式（store.mode，互斥——只有对应模式才能选/编对应对象）：
 * - none：浏览，不响应画布编辑
 * - anchor（锚点模式）：anchorTool select=点选/拖拽锚点、add=点行域内落锚
 *   （点已有锚点 = 插入其后）、del=点锚点即删除
 * - domain（域模式）：domainTool select=点选/拖动/四角弧形拉伸行域、
 *   add=点画布新建行域
 * 缩放：Ctrl/Alt+滚轮。详见 IB-20261229-002/010/013/015。
 */
import { computed, ref, watch } from 'vue';
import { useJianpuStore } from '@/stores/jianpu';
import { META_KIND_NAMES, type JianpuAnchor, type JianpuMeta, type JianpuRowDomain } from '@/domain/jianpu';
import type { DetectResultLine } from '@/domain/jianpuDetect';

const store = useJianpuStore();
const scrollEl = ref<HTMLElement | null>(null);
const stageEl = ref<HTMLElement | null>(null);

const page = computed(() => store.page);
const stageWidth = computed(() => (page.value ? Math.round(page.value.width * store.zoom) : 0));
const stageHeight = computed(() => (page.value ? Math.round(page.value.height * store.zoom) : 0));

const pageAnchors = computed(() =>
  store.doc.anchors.filter((a) => a.page === store.currentPage),
);
const pageMetas = computed(() =>
  store.doc.metas.filter((m) => m.page === store.currentPage),
);
const pageDomains = computed(() =>
  store.doc.domains.filter((d) => d.page === store.currentPage),
);
/**
 * 位置标签缓存：全局序号 / 行域行序 / 域内列序。
 * 一次性计算（O(n log n)），替代渲染时每锚点调 colIndexOf 各排一次序
 * ——那是行域拖动卡顿的主因（数百锚点 × 每帧重排）。
 */
const posMaps = computed(() => {
  const seq = new Map<string, number>();
  store.doc.anchors.forEach((a, i) => seq.set(a.id, i + 1));
  const row = new Map<string, number>();
  store.doc.domains.forEach((d, i) => row.set(d.id, i + 1));
  const col = new Map<string, number>();
  const groups = new Map<string, JianpuAnchor[]>();
  for (const a of store.doc.anchors) {
    if (!a.domainId) continue;
    const l = groups.get(a.domainId);
    if (l) l.push(a);
    else groups.set(a.domainId, [a]);
  }
  for (const list of groups.values()) {
    [...list].sort((p, q) => p.x - q.x).forEach((a, i) => col.set(a.id, i + 1));
  }
  return { seq, row, col };
});

/** 位置标签：域内显示 R-C（二维索引），未入域显示 #全局序号 */
function idxLabel(id: string): string {
  const { seq, row, col } = posMaps.value;
  const c = col.get(id);
  if (c === undefined) return `#${seq.get(id) ?? '?'}`;
  const a = store.doc.anchors.find((e) => e.id === id);
  const r = a?.domainId ? row.get(a.domainId) ?? '?' : '?';
  return `${r}-${c}`;
}

/** 舞台 class：工作模式 + 子工具（决定光标与交互门禁） */
const stageClass = computed(() => {
  if (store.mode === 'anchor') return [`mode-anchor`, `tool-${store.anchorTool}`];
  if (store.mode === 'domain') return [`mode-domain`, `tool-${store.domainTool}`];
  return 'mode-none';
});

function metaStyle(m: JianpuMeta) {
  return {
    left: m.x * 100 + '%',
    top: m.y * 100 + '%',
    width: m.w * 100 + '%',
    height: m.h * 100 + '%',
  };
}

function domainStyle(d: JianpuRowDomain) {
  return {
    left: d.x * 100 + '%',
    top: d.y * 100 + '%',
    width: d.w * 100 + '%',
    height: d.h * 100 + '%',
  };
}

/** 选中锚点所在的行域（画布上给它弱高亮，提示归属） */
const selAnchorDomainId = computed(() => {
  const a = store.doc.anchors.find((e) => e.id === store.selectedAnchorId);
  return a?.domainId ?? null;
});
/**
 * 域模式标示：受当前可见行域（选中域/归属提示域）支配的锚点加 gov 标记，
 * 一眼区分「这个域管哪些锚点」。
 */
const governedIds = computed(() => {
  const ids = new Set<string>();
  if (store.mode !== 'domain') return ids;
  for (const d of visibleDomains.value) {
    for (const a of store.doc.anchors) {
      if (a.domainId === d.id) ids.add(a.id);
    }
  }
  return ids;
});
/**
 * 行域可见性收敛（IB-20261229-012 ②）：只渲染「选中域」与「选中锚点所属域」，
 * 其余隐藏——全部显示时多行虚线框堆叠难以辨认；点击谱行/锚点即显示所属域。
 */
const visibleDomains = computed(() =>
  pageDomains.value.filter(
    (d) =>
      d.id === store.selectedDomainId ||
      d.id === flashDomainId.value ||
      (selAnchorDomainId.value && d.id === selAnchorDomainId.value),
  ),
);

/** 锚点模式域感知：行域隐藏但仍监听——点击行域区域短暂显示域框并提示行号 */
const flashDomainId = ref<string | null>(null);
let flashTimer: ReturnType<typeof setTimeout> | undefined;
function flashDomain(id: string | null) {
  flashDomainId.value = id;
  if (flashTimer) clearTimeout(flashTimer);
  if (id) flashTimer = setTimeout(() => (flashDomainId.value = null), 1400);
}

/** 重新识别打字机动画：按锚点数量调速（总时长约 1s，单枚间隔 30~150ms） */
const twIndex = computed(() => {
  const map = new Map<string, number>();
  const ids = store.recallBatch;
  if (ids.length) {
    const interval = Math.max(30, Math.min(150, 1000 / ids.length));
    ids.forEach((id, i) => map.set(id, i * interval));
  }
  return map;
});

function anchorTwStyle(a: JianpuAnchor) {
  const delay = twIndex.value.get(a.id);
  return delay === undefined
    ? anchorStyle(a)
    : { ...anchorStyle(a), animationDelay: `${delay}ms` };
}

function anchorStyle(a: JianpuAnchor) {
  return {
    left: a.x * 100 + '%',
    top: a.y * 100 + '%',
  };
}

function metaLabel(m: JianpuMeta): string {
  return META_KIND_NAMES[m.kind] + (m.text ? '：' + m.text : '');
}

function selectMeta(e: PointerEvent, id: string) {
  e.stopPropagation();
  store.selectMeta(id);
}

/**
 * 拖拽状态（IB-20261229-013 ②：拖拽期间零响应式）。
 * 拖拽预览直接写 DOM（域框 left/top/width/height；move 模式成员锚点用
 * transform 平移；锚点拖拽 left/top），不经过任何响应式 ref——
 * 否则每帧全量重渲染数百锚点 vnode 造成卡顿。pointerup 一次性提交 store。
 */
type Rect = { x: number; y: number; w: number; h: number };
type DomainDrag = {
  id: string;
  mode: 'move' | 'tl' | 'tr' | 'bl' | 'br';
  startX: number;
  startY: number;
  rect: Rect;
  next: Rect | null;
  el: HTMLElement;
  /** move 模式：域内成员锚点 id（拖拽时同步平移预览） */
  memberIds: string[];
};
type AnchorDrag = {
  id: string;
  el: HTMLElement;
  pos: { x: number; y: number } | null;
};
let domainDrag: DomainDrag | null = null;
let anchorDrag: AnchorDrag | null = null;
let lastMoveEvt: PointerEvent | null = null;
let rafPending = false;

/** 行域矩形约束（整体移动）：不越出页面、最小尺寸（与 store.updateDomainRect 一致） */
function clampRect(r: Rect): Rect {
  const x = Math.min(1, Math.max(0, r.x));
  const y = Math.min(1, Math.max(0, r.y));
  return {
    x,
    y,
    w: Math.max(0.02, Math.min(r.w, 1 - x)),
    h: Math.max(0.02, Math.min(r.h, 1 - y)),
  };
}

/** 角点拉伸约束：最小尺寸时固定对角，页界裁剪 */
function normRect(r: Rect): Rect {
  const MIN = 0.02;
  let { x, y, w, h } = r;
  if (w < MIN) {
    x = x + w - MIN;
    w = MIN;
  }
  if (h < MIN) {
    y = y + h - MIN;
    h = MIN;
  }
  if (x < 0) {
    w += x;
    x = 0;
  }
  if (y < 0) {
    h += y;
    y = 0;
  }
  if (x + w > 1) w = 1 - x;
  if (y + h > 1) h = 1 - y;
  return { x, y, w: Math.max(MIN, w), h: Math.max(MIN, h) };
}

/**
 * 锚点行域约束：x 锁在域内（留 0.6% 边距），y 锁到基准锚点。
 * 未入域/无基准锚点自由。
 */
function constrainAnchor(
  a: JianpuAnchor,
  nx: number,
  ny: number,
): { x: number; y: number } {
  let x = Math.min(1, Math.max(0, nx));
  let y = Math.min(1, Math.max(0, ny));
  const dom = a.domainId
    ? store.doc.domains.find((d) => d.id === a.domainId)
    : null;
  if (dom) {
    const m = 0.006;
    const lo = Math.min(dom.x + m, dom.x + dom.w - m);
    const hi = Math.max(dom.x + m, dom.x + dom.w - m);
    x = Math.min(Math.max(x, lo), hi);
    if (dom.baseAnchorId && dom.baseAnchorId !== a.id) {
      const base = store.doc.anchors.find((e) => e.id === dom.baseAnchorId);
      if (base) y = base.y;
    }
  }
  return { x, y };
}

function onWheel(e: WheelEvent) {
  if (!(e.ctrlKey || e.metaKey || e.altKey)) return;
  e.preventDefault();
  const dir = e.deltaY < 0 ? 1 : -1;
  store.setZoom(store.zoom * (1 + dir * 0.15));
}

function stagePos(e: PointerEvent): { x: number; y: number } | null {
  const el = stageEl.value;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / rect.width,
    y: (e.clientY - rect.top) / rect.height,
  };
}

function onStageDown(e: PointerEvent) {
  if (!page.value) return;
  const pos = stagePos(e);
  if (!pos) return;
  // 浏览模式不响应编辑
  if (store.mode === 'none') return;
  if (store.mode === 'domain') {
    if (store.domainTool === 'add') {
      // 拖拽绘制矩形，松手创建；纯点击走 onDrawUp 的点击语义（选中/提示）
      drawStart = { x: pos.x, y: pos.y, px: e.clientX, py: e.clientY };
      drawRect.value = null;
      window.addEventListener('pointermove', onDrawMove);
      window.addEventListener('pointerup', onDrawUp, { once: true });
      return;
    }
    // 选择工具：点行选域（命中行域即选中；空白处取消选中）——
    // 锚点图标在域模式下 pointer-events:none，点击落在本处理（IB-016 修复）
    const dom = store.doc.domains.find(
      (d) =>
        d.page === store.currentPage &&
        pos.x >= d.x &&
        pos.x <= d.x + d.w &&
        pos.y >= d.y &&
        pos.y <= d.y + d.h,
    );
    store.selectDomain(dom ? dom.id : null);
    return;
  }
  // 锚点模式
  if (store.anchorTool === 'add') {
    store.addAnchorAt(store.currentPage, pos.x, pos.y);
    return;
  }
  // 选择/删除工具：点击行域区域（域隐藏但仍可感知）→ 短暂显示域框并提示行号，
  // 便于把新增锚点快速归组；空白处取消锚点选中
  const dom = store.doc.domains.find(
    (d) =>
      d.page === store.currentPage &&
      pos.x >= d.x &&
      pos.x <= d.x + d.w &&
      pos.y >= d.y &&
      pos.y <= d.y + d.h,
  );
  if (dom && store.anchorTool === 'select') {
    flashDomain(dom.id);
    const r = posMaps.value.row.get(dom.id) ?? '?';
    store.lastMessage = `此区域是行域 ${r}：切换「＋锚点」后在此点击即可归组落锚`;
    return;
  }
  store.selectAnchor(null);
}

/** 域模式「＋行域」拖拽绘制状态（预览矩形归一化坐标） */
const drawRect = ref<{ x: number; y: number; w: number; h: number } | null>(null);
let drawStart: { x: number; y: number; px: number; py: number } | null = null;

function onDrawMove(e: PointerEvent) {
  if (!drawStart) return;
  const pos = stagePos(e);
  if (!pos) return;
  drawRect.value = {
    x: Math.min(drawStart.x, pos.x),
    y: Math.min(drawStart.y, pos.y),
    w: Math.abs(pos.x - drawStart.x),
    h: Math.abs(pos.y - drawStart.y),
  };
}

function onDrawUp(e: PointerEvent) {
  window.removeEventListener('pointermove', onDrawMove);
  const start = drawStart;
  drawStart = null;
  const rect = drawRect.value;
  drawRect.value = null;
  if (!start) return;
  // 拖拽距离超过 6px 才算绘制：纯点击不产生退化小框
  const moved = Math.hypot(e.clientX - start.px, e.clientY - start.py);
  if (rect && moved > 6) {
    store.addDomainRect(store.currentPage, rect.x, rect.y, rect.w, rect.h);
    return;
  }
  // 纯点击：命中已有行域 → 选中（切换到选择工具语义）；空白 → 提示拖拽绘制
  const pos = stagePos(e) ?? start;
  const dom = store.doc.domains.find(
    (d) =>
      d.page === store.currentPage &&
      pos.x >= d.x &&
      pos.x <= d.x + d.w &&
      pos.y >= d.y &&
      pos.y <= d.y + d.h,
  );
  if (dom) {
    store.setDomainTool('select');
    store.selectDomain(dom.id);
  } else {
    store.lastMessage = '拖拽绘制行域区域（松手创建）；点击已有行域可选中';
  }
}

function onAnchorDown(e: PointerEvent, id: string) {
  // 门禁：只有锚点模式可交互锚点
  if (store.mode !== 'anchor') return;
  if (store.anchorTool === 'add') {
    // 点已有锚点 = 在其后插入
    e.stopPropagation();
    const pos = stagePos(e);
    store.pendingAfterId = id;
    if (pos) store.addAnchorAt(store.currentPage, pos.x, pos.y);
    return;
  }
  if (store.anchorTool === 'del') {
    e.stopPropagation();
    store.deleteAnchor(id);
    return;
  }
  e.stopPropagation();
  anchorDrag = {
    id,
    el: e.currentTarget as HTMLElement,
    pos: null,
  };
  store.selectAnchor(id);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

function onDomainDown(e: PointerEvent, d: JianpuRowDomain) {
  // 门禁：只有域模式的选择工具可选中/拖动行域
  if (store.mode !== 'domain' || store.domainTool !== 'select') return;
  e.stopPropagation();
  store.selectDomain(d.id);
  const pos = stagePos(e);
  if (!pos) return;
  domainDrag = {
    id: d.id,
    mode: 'move',
    startX: pos.x,
    startY: pos.y,
    rect: { x: d.x, y: d.y, w: d.w, h: d.h },
    next: null,
    el: e.currentTarget as HTMLElement,
    memberIds: store.doc.anchors.filter((a) => a.domainId === d.id).map((a) => a.id),
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

/** 四角弧形把手：拖角 = 同时调整相邻两边（IB-20261229-015 ②） */
function onCornerDown(
  e: PointerEvent,
  d: JianpuRowDomain,
  mode: 'tl' | 'tr' | 'bl' | 'br',
) {
  if (store.mode !== 'domain' || store.domainTool !== 'select') return;
  e.stopPropagation();
  store.selectDomain(d.id);
  const pos = stagePos(e);
  if (!pos) return;
  domainDrag = {
    id: d.id,
    mode,
    startX: pos.x,
    startY: pos.y,
    rect: { x: d.x, y: d.y, w: d.w, h: d.h },
    next: null,
    el: (e.currentTarget as HTMLElement).parentElement as HTMLElement,
    memberIds: [],
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

/** pointermove 只记事件，实际处理按 rAF 对齐帧率（高刷鼠标下每帧最多一次） */
function onMove(e: PointerEvent) {
  lastMoveEvt = e;
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(applyMove);
}

function applyMove() {
  rafPending = false;
  const e = lastMoveEvt;
  if (!e) return;
  const pos = stagePos(e);
  if (!pos) return;
  const st = stageEl.value;
  if (anchorDrag) {
    const a = store.doc.anchors.find((el) => el.id === anchorDrag!.id);
    if (!a) return;
    const p = constrainAnchor(a, pos.x, pos.y);
    // 直接写 DOM（零响应式更新），pointerup 一次性提交
    anchorDrag.pos = p;
    anchorDrag.el.style.left = p.x * 100 + '%';
    anchorDrag.el.style.top = p.y * 100 + '%';
    return;
  }
  if (domainDrag) {
    const dx = pos.x - domainDrag.startX;
    const dy = pos.y - domainDrag.startY;
    const r = domainDrag.rect;
    const p = domainDrag;
    let rect: Rect;
    if (p.mode === 'move') {
      rect = clampRect({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });
    } else if (p.mode === 'tl') {
      rect = normRect({ x: r.x + dx, y: r.y + dy, w: r.w - dx, h: r.h - dy });
    } else if (p.mode === 'tr') {
      rect = normRect({ x: r.x, y: r.y + dy, w: r.w + dx, h: r.h - dy });
    } else if (p.mode === 'bl') {
      rect = normRect({ x: r.x + dx, y: r.y, w: r.w - dx, h: r.h + dy });
    } else {
      rect = normRect({ x: r.x, y: r.y, w: r.w + dx, h: r.h + dy });
    }
    p.next = rect;
    p.el.style.left = rect.x * 100 + '%';
    p.el.style.top = rect.y * 100 + '%';
    p.el.style.width = rect.w * 100 + '%';
    p.el.style.height = rect.h * 100 + '%';
    // move 模式：成员锚点用 transform 平移预览（等比/非等比提交时才重映射）
    if (p.mode === 'move' && st) {
      const px = (rect.x - r.x) * st.offsetWidth;
      const py = (rect.y - r.y) * st.offsetHeight;
      for (const id of p.memberIds) {
        const el = st.querySelector<HTMLElement>(`[data-anchor-id="${id}"]`);
        if (el) el.style.transform = `translate(${px}px, ${py}px)`;
      }
    }
  }
}

function onUp() {
  window.removeEventListener('pointermove', onMove);
  if (anchorDrag) {
    const { id, pos, el } = anchorDrag;
    if (pos) {
      store.updateAnchor(id, pos);
      const a = store.doc.anchors.find((e2) => e2.id === id);
      if (a?.domainId) store.alignDomainY(a.domainId);
      // 内联样式对齐最终值（随后由绑定接管）
      el.style.left = pos.x * 100 + '%';
      el.style.top = pos.y * 100 + '%';
    }
  }
  anchorDrag = null;
  if (domainDrag) {
    const p = domainDrag;
    if (p.next) store.updateDomainRect(p.id, p.next);
    if (p.next) {
      // 内联样式对齐最终提交值（响应式绑定随后接管，保持一致避免闪跳）
      p.el.style.left = p.next.x * 100 + '%';
      p.el.style.top = p.next.y * 100 + '%';
      p.el.style.width = p.next.w * 100 + '%';
      p.el.style.height = p.next.h * 100 + '%';
    }
    const st = stageEl.value;
    if (st) {
      for (const id of p.memberIds) {
        const el = st.querySelector<HTMLElement>(`[data-anchor-id="${id}"]`);
        if (el) el.style.transform = '';
      }
    }
  }
  domainDrag = null;
}

function detectStyle(l: DetectResultLine) {
  let x0 = 1;
  let y0 = 1;
  let x1 = 0;
  let y1 = 0;
  for (const t of l.tokens) {
    x0 = Math.min(x0, t.x0);
    y0 = Math.min(y0, t.y0);
    x1 = Math.max(x1, t.x1);
    y1 = Math.max(y1, t.y1);
  }
  return {
    left: x0 * 100 + '%',
    top: y0 * 100 + '%',
    width: (x1 - x0) * 100 + '%',
    height: (y1 - y0) * 100 + '%',
  };
}

function fitZoom() {
  const el = scrollEl.value;
  const p = page.value;
  if (!el || !p || !p.width) return;
  store.setZoom((el.clientWidth - 28) / p.width);
}

/** 序列 → 画布联动：选中锚点变化时，把画布滚动到该锚点可见位置 */
watch(
  () => store.selectedAnchorId,
  (id) => {
    if (!id) return;
    const a = store.doc.anchors.find((e) => e.id === id);
    const el = scrollEl.value;
    const st = stageEl.value;
    if (!a || a.page !== store.currentPage || !el || !st) return;
    const px = st.offsetLeft + a.x * st.offsetWidth;
    const py = st.offsetTop + a.y * st.offsetHeight;
    const visL = el.scrollLeft;
    const visT = el.scrollTop;
    const out =
      px < visL + 48 ||
      px > visL + el.clientWidth - 48 ||
      py < visT + 48 ||
      py > visT + el.clientHeight - 48;
    if (out) {
      el.scrollTo({
        left: Math.max(0, px - el.clientWidth / 2),
        top: Math.max(0, py - el.clientHeight / 2),
        behavior: 'smooth',
      });
    }
  },
);

defineExpose({ fitZoom });
</script>

<template>
  <div ref="scrollEl" class="jp-scroll">
    <div v-if="!page?.dataUrl" class="jp-empty">
      <p>
        {{
          page?.needsImage
            ? '该页图片在本地保存时已剥离，请重新「导入图片」回填（锚点数据完好）'
            : '请先在上方「导入图片」选择简谱照片/截图'
        }}
      </p>
    </div>
    <div
      v-else
      ref="stageEl"
      class="jp-stage"
      :class="stageClass"
      :style="{ width: stageWidth + 'px', height: stageHeight + 'px' }"
      @pointerdown="onStageDown"
      @wheel="onWheel"
    >
      <img class="jp-img" :src="page.dataUrl" draggable="false" alt="简谱页面" />
      <div
        v-for="l in store.detectedLines"
        :key="l.index"
        class="jp-detect"
        :class="{ on: store.selectedLines.includes(l.index) }"
        :style="detectStyle(l)"
      ></div>

      <!-- 行域虚线框：仅显示选中域/选中锚点所属域；可拖动、四边拉伸；选中玫瑰红高亮 -->
      <div
        v-for="d in visibleDomains"
        :key="d.id"
        class="jp-domain"
        :class="{
          sel: d.id === store.selectedDomainId,
          hint: d.id === selAnchorDomainId && d.id !== store.selectedDomainId,
        }"
        :style="domainStyle(d)"
        @pointerdown="onDomainDown($event, d)"
      >
        <span class="d-tag">
          行域 {{ posMaps.row.get(d.id) }}
          <button
            v-if="d.id === store.selectedDomainId"
            class="d-del"
            type="button"
            title="删除行域（含其锚点）"
            @pointerdown.stop="store.deleteDomain(d.id)"
          >✕</button>
        </span>
        <template v-if="d.id === store.selectedDomainId">
          <span class="c-corner tl" title="拖动拉伸（左上角）" @pointerdown.stop="onCornerDown($event, d, 'tl')"></span>
          <span class="c-corner tr" title="拖动拉伸（右上角）" @pointerdown.stop="onCornerDown($event, d, 'tr')"></span>
          <span class="c-corner bl" title="拖动拉伸（左下角）" @pointerdown.stop="onCornerDown($event, d, 'bl')"></span>
          <span class="c-corner br" title="拖动拉伸（右下角）" @pointerdown.stop="onCornerDown($event, d, 'br')"></span>
        </template>
      </div>

      <div
        v-for="m in pageMetas"
        :key="m.id"
        class="jp-meta"
        :class="{ sel: m.id === store.selectedMetaId }"
        :style="metaStyle(m)"
        @pointerdown="selectMeta($event, m.id)"
      >
        <div class="m-tag">{{ metaLabel(m) }}</div>
      </div>
      <!-- 域模式「＋行域」拖拽绘制预览 -->
      <div
        v-if="drawRect"
        class="jp-draw"
        :style="{
          left: drawRect.x * 100 + '%',
          top: drawRect.y * 100 + '%',
          width: drawRect.w * 100 + '%',
          height: drawRect.h * 100 + '%',
        }"
      ></div>
      <template v-if="store.showAnchors">
        <div
          v-for="a in pageAnchors"
          :key="a.id"
          :data-anchor-id="a.id"
          class="jp-anchor"
          :class="{
            sel: a.id === store.selectedAnchorId,
            manual: a.source === 'manual',
            base: a.domainId && store.doc.domains.find((d) => d.id === a.domainId)?.baseAnchorId === a.id,
            gov: governedIds.has(a.id),
            tw: twIndex.has(a.id),
          }"
          :style="anchorTwStyle(a)"
          :title="`位置 ${idxLabel(a.id)} ${a.label || '待补'}`"
          @pointerdown="onAnchorDown($event, a.id)"
        >
          <!-- 锚点图标：纯 SVG 圆环 + 内十字，任意缩放不失真 -->
          <svg class="mag" viewBox="0 0 24 24" aria-hidden="true">
            <circle class="lens" cx="12" cy="12" r="8.2" />
            <line class="plus-v" x1="12" y1="8.2" x2="12" y2="15.8" />
            <line class="plus-h" x1="8.2" y1="12" x2="15.8" y2="12" />
          </svg>
          <div class="bubble">
            <span class="seq">{{ idxLabel(a.id) }}</span>
            <span class="lbl">{{ a.label || '?' }}</span>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.jp-scroll {
  flex: 1;
  min-width: 0;
  overflow: auto;
  background: var(--bg);
  padding: 14px;
}
.jp-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-muted);
}
.jp-stage {
  position: relative;
  margin: 0 auto;
  user-select: none;
  touch-action: none;
}
.jp-stage.mode-none {
  cursor: default;
}
.jp-stage.mode-anchor.tool-add {
  cursor: copy;
}
.jp-stage.mode-anchor.tool-del {
  cursor: pointer;
}
.jp-stage.mode-domain.tool-add {
  cursor: crosshair;
}
.jp-img {
  width: 100%;
  height: 100%;
  display: block;
  box-shadow: 0 2px 14px rgba(0, 0, 0, 0.18);
}
.jp-detect {
  position: absolute;
  border: 1px dashed rgba(37, 99, 235, 0.35);
  pointer-events: none;
}
.jp-detect.on {
  border-color: rgba(37, 99, 235, 0.9);
  background: rgba(37, 99, 235, 0.08);
}
/* 域模式「＋行域」拖拽绘制预览框 */
.jp-draw {
  position: absolute;
  border: 2px dashed rgba(225, 41, 72, 0.8);
  background: rgba(225, 41, 72, 0.06);
  pointer-events: none;
}
/* ---- 行域虚线框 ---- */
.jp-domain {
  position: absolute;
  border: 2px dashed rgba(37, 99, 235, 0.45);
  border-radius: 6px;
  background: rgba(37, 99, 235, 0.04);
  cursor: default;
}
/* 包含选中锚点：归属提示（虚线加亮，不改线型） */
.jp-domain.hint {
  border-color: rgba(37, 99, 235, 0.9);
}
/* 选中行域：仅虚线变色（玫瑰红），无阴影/实线/光晕（IB-20261229-015 ①） */
.jp-domain.sel {
  border-color: #e11d48;
  background: rgba(225, 41, 72, 0.06);
  z-index: 2;
}
.jp-stage.mode-domain.tool-select .jp-domain {
  cursor: move;
}
.jp-domain .d-tag {
  position: absolute;
  left: 0;
  top: -18px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  font-size: 10px;
  line-height: 16px;
  padding: 0 7px;
  border-radius: 8px;
  background: rgba(37, 99, 235, 0.85);
  color: #fff;
  font-weight: 600;
  pointer-events: none;
}
.jp-domain.sel .d-tag {
  background: #e11d48;
  pointer-events: auto;
}
.jp-domain .d-del {
  border: none;
  background: transparent;
  color: #fff;
  font-size: 10px;
  line-height: 14px;
  cursor: pointer;
  padding: 0 2px;
}
.jp-domain .d-del:hover {
  color: #fecaca;
}
/* 四角弧形把手（选中时出现）：四分之一圆角贴在角顶点外侧，拖角同时调两邻边 */
.jp-domain .c-corner {
  position: absolute;
  width: 13px;
  height: 13px;
  border: 2.5px solid #e11d48;
  pointer-events: auto;
}
.jp-domain .c-corner.tl {
  left: -8px;
  top: -8px;
  border-right: none;
  border-bottom: none;
  border-top-left-radius: 13px;
  cursor: nwse-resize;
}
.jp-domain .c-corner.tr {
  right: -8px;
  top: -8px;
  border-left: none;
  border-bottom: none;
  border-top-right-radius: 13px;
  cursor: nesw-resize;
}
.jp-domain .c-corner.bl {
  left: -8px;
  bottom: -8px;
  border-right: none;
  border-top: none;
  border-bottom-left-radius: 13px;
  cursor: nesw-resize;
}
.jp-domain .c-corner.br {
  right: -8px;
  bottom: -8px;
  border-left: none;
  border-top: none;
  border-bottom-right-radius: 13px;
  cursor: nwse-resize;
}
.jp-domain .c-corner:hover {
  border-color: #fb7185;
  border-width: 3.5px;
}
/* ---- 放大镜锚点：画布上只留图标，文字信息在右侧网格（解决堆叠） ---- */
.jp-anchor {
  position: absolute;
  width: 0;
  height: 0;
  /* 仅锚点模式可命中（域/浏览模式穿透到舞台，避免拦截行域点选） */
  pointer-events: none;
  touch-action: none;
  color: var(--accent);
  filter: drop-shadow(0 1px 2.5px rgba(0, 0, 0, 0.5));
}
.jp-stage.mode-anchor .jp-anchor {
  pointer-events: auto;
  cursor: grab;
}
.jp-stage.mode-anchor .jp-anchor:active {
  cursor: grabbing;
}
.jp-anchor.manual {
  color: #d97706;
}
/* 重新识别打字机动画：recallBatch 内按 animation-delay 依次显现 */
.jp-anchor.tw {
  animation: tw-in 0.22s ease-out both;
}
@keyframes tw-in {
  from {
    opacity: 0;
    transform: scale(0.4);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
/* 域模式：受可见行域支配的锚点（与域边框同色，明示归属） */
.jp-anchor.gov {
  color: #e11d48;
}
.jp-anchor.gov .lens {
  fill: rgba(225, 41, 72, 0.2);
}
.jp-anchor.gov .bubble {
  background: #e11d48;
}
.jp-anchor .mag {
  position: absolute;
  width: 16px;
  height: 16px;
  /* 图标几何中心精确对准锚点（= 数字中心），圆环套在数字上 */
  transform: translate(-50%, -50%);
  overflow: visible;
}
.jp-anchor .lens {
  fill: rgba(255, 255, 255, 0.22);
  stroke: currentColor;
  stroke-width: 2.6;
}
.jp-anchor .plus-v,
.jp-anchor .plus-h {
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
}
/* 基准锚点：内十字加重，提示 y 以它为准 */
.jp-anchor.base .plus-v,
.jp-anchor.base .plus-h {
  stroke-width: 3.2;
}
.jp-anchor:hover .mag {
  width: 19px;
  height: 19px;
}
.jp-anchor.sel .mag {
  width: 22px;
  height: 22px;
}
.jp-anchor.sel {
  color: #e11d48; /* 玫瑰红：选中锚点 */
}
.jp-anchor.sel .lens {
  fill: rgba(225, 41, 72, 0.2);
}
/* 序号/标签气泡：仅选中或悬停时出现；显示在锚点下方（锚点挂在数字下，上方是数字不能遮挡） */
.jp-anchor .bubble {
  position: absolute;
  left: 12px;
  top: 10px;
  display: none;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
  font-size: 10px;
  line-height: 16px;
  padding: 0 6px;
  border-radius: 8px;
  background: var(--accent);
  border: 1px solid rgba(255, 255, 255, 0.55);
  color: #fff;
  font-weight: 700;
  pointer-events: none;
  z-index: 3;
}
.jp-anchor.manual .bubble {
  background: #d97706;
}
.jp-anchor.sel .bubble {
  background: #e11d48;
}
.jp-anchor:hover .bubble,
.jp-anchor.sel .bubble {
  display: inline-flex;
}
.jp-anchor .seq {
  display: inline-block;
  min-width: 13px;
  border-right: 1px solid rgba(255, 255, 255, 0.45);
  padding-right: 4px;
  font-size: 9px;
  font-weight: 400;
  color: rgba(255, 255, 255, 0.85);
}
/* 独立内容（调号/拍号/速度）：琥珀色虚线框 + 角标 */
.jp-meta {
  position: absolute;
  border: 2px dashed #d97706;
  border-radius: 4px;
  background: rgba(217, 119, 6, 0.08);
  cursor: pointer;
}
.jp-meta.sel {
  border-style: solid;
  background: rgba(217, 119, 6, 0.16);
}
.jp-meta .m-tag {
  position: absolute;
  left: 0;
  bottom: -18px;
  white-space: nowrap;
  font-size: 10px;
  line-height: 16px;
  padding: 0 7px;
  border-radius: 8px;
  background: #d97706;
  color: #fff;
  font-weight: 600;
  pointer-events: none;
}
</style>

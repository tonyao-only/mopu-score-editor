<script setup lang="ts">
/**
 * 简谱画布：页面图片 + 识别预览框 + 行域虚线框 + 锚点覆盖层。
 * 编辑模式（store.editMode）：
 * - none：点锚点选中/拖拽（域内 y 由基准锚点统一）；点行域选中/拖动/四边拉伸
 * - addAnchor：点行域内落锚（点已有锚点 = 插入其后）；域外提示
 * - delAnchor：点锚点即删除
 * - addDomain：点画布新建行域（虚线框）
 * 缩放：Ctrl/Alt+滚轮。详见 IB-20261229-002/010。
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

function metaStyle(m: JianpuMeta) {
  return {
    left: m.x * 100 + '%',
    top: m.y * 100 + '%',
    width: m.w * 100 + '%',
    height: m.h * 100 + '%',
  };
}

function domainStyle(d: JianpuRowDomain) {
  // 拖拽中的行域用本地矩形（避免写 store 引发全量重渲染）
  const r = d.id === domainDragId && dragRect.value ? dragRect.value : d;
  return {
    left: r.x * 100 + '%',
    top: r.y * 100 + '%',
    width: r.w * 100 + '%',
    height: r.h * 100 + '%',
  };
}

/** 选中锚点所在的行域（画布上给它弱高亮，提示归属） */
const selAnchorDomainId = computed(() => {
  const a = store.doc.anchors.find((e) => e.id === store.selectedAnchorId);
  return a?.domainId ?? null;
});

function anchorStyle(a: JianpuAnchor) {
  const p = a.id === anchorDragId ? dragAnchorPos.value : null;
  return {
    left: (p ? p.x : a.x) * 100 + '%',
    top: (p ? p.y : a.y) * 100 + '%',
  };
}

function metaLabel(m: JianpuMeta): string {
  return META_KIND_NAMES[m.kind] + (m.text ? '：' + m.text : '');
}

function selectMeta(e: PointerEvent, id: string) {
  e.stopPropagation();
  store.selectMeta(id);
}

/** 拖拽状态：锚点 or 行域（移动/四边拉伸） */
type DomainDrag = {
  id: string;
  mode: 'move' | 'top' | 'bottom' | 'left' | 'right';
  startX: number;
  startY: number;
  rect: { x: number; y: number; w: number; h: number };
};
type Rect = { x: number; y: number; w: number; h: number };
let anchorDragId: string | null = null;
/** 拖拽中的锚点坐标：本地状态（不写 store），pointerup 时一次性提交——避免每帧全量重渲染 */
const dragAnchorPos = ref<{ x: number; y: number } | null>(null);
let domainDrag: DomainDrag | null = null;
let domainDragId: string | null = null;
/** 拖拽中的行域矩形：本地状态，pointerup 时提交 */
const dragRect = ref<Rect | null>(null);
let lastMoveEvt: PointerEvent | null = null;
let rafPending = false;

/** 行域矩形约束：不越出页面、最小尺寸（与 store.updateDomainRect 一致） */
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
  if (!page.value || store.editMode === 'none' || store.editMode === 'delAnchor') return;
  const pos = stagePos(e);
  if (!pos) return;
  if (store.editMode === 'addDomain') store.addDomainAt(store.currentPage, pos.x, pos.y);
  else if (store.editMode === 'addAnchor') store.addAnchorAt(store.currentPage, pos.x, pos.y);
}

function onAnchorDown(e: PointerEvent, id: string) {
  if (store.editMode === 'addAnchor') {
    // 点已有锚点 = 在其后插入
    e.stopPropagation();
    const pos = stagePos(e);
    store.pendingAfterId = id;
    if (pos) store.addAnchorAt(store.currentPage, pos.x, pos.y);
    return;
  }
  if (store.editMode === 'delAnchor') {
    e.stopPropagation();
    store.deleteAnchor(id);
    return;
  }
  e.stopPropagation();
  anchorDragId = id;
  store.selectAnchor(id);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

function onDomainDown(e: PointerEvent, d: JianpuRowDomain) {
  // 新增锚点/新建行域模式：交给舞台统一处理（冒泡）
  if (store.editMode === 'addAnchor' || store.editMode === 'addDomain') return;
  e.stopPropagation();
  store.selectDomain(d.id);
  if (store.editMode !== 'none') return;
  const pos = stagePos(e);
  if (!pos) return;
  domainDrag = {
    id: d.id,
    mode: 'move',
    startX: pos.x,
    startY: pos.y,
    rect: { x: d.x, y: d.y, w: d.w, h: d.h },
  };
  domainDragId = d.id;
  dragRect.value = null;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

function onEdgeDown(
  e: PointerEvent,
  d: JianpuRowDomain,
  mode: 'top' | 'bottom' | 'left' | 'right',
) {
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
  };
  domainDragId = d.id;
  dragRect.value = null;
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
  if (anchorDragId) {
    const a = store.doc.anchors.find((el) => el.id === anchorDragId);
    if (!a) return;
    // 本地预览：不写 store，拖完提交
    dragAnchorPos.value = constrainAnchor(a, pos.x, pos.y);
    return;
  }
  if (domainDrag) {
    const dx = pos.x - domainDrag.startX;
    const dy = pos.y - domainDrag.startY;
    const r = domainDrag.rect;
    const p = domainDrag;
    if (p.mode === 'move') {
      dragRect.value = clampRect({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });
    } else if (p.mode === 'top') {
      dragRect.value = clampRect({ x: r.x, y: r.y + dy, w: r.w, h: r.h - dy });
    } else if (p.mode === 'bottom') {
      dragRect.value = clampRect({ x: r.x, y: r.y, w: r.w, h: r.h + dy });
    } else if (p.mode === 'left') {
      dragRect.value = clampRect({ x: r.x + dx, y: r.y, w: r.w - dx, h: r.h });
    } else {
      dragRect.value = clampRect({ x: r.x, y: r.y, w: r.w + dx, h: r.h });
    }
  }
}

function onUp() {
  window.removeEventListener('pointermove', onMove);
  if (anchorDragId) {
    // 一次性提交拖拽结果（store 侧再做一遍约束兜底），随后强制域内 y 一致
    const id = anchorDragId;
    if (dragAnchorPos.value) store.updateAnchor(id, dragAnchorPos.value);
    const a = store.doc.anchors.find((el) => el.id === id);
    if (a?.domainId) store.alignDomainY(a.domainId);
  }
  anchorDragId = null;
  dragAnchorPos.value = null;
  if (domainDrag && dragRect.value) {
    store.updateDomainRect(domainDrag.id, dragRect.value);
  }
  domainDrag = null;
  domainDragId = null;
  dragRect.value = null;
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
      :class="`mode-${store.editMode}`"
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

      <!-- 行域虚线框：可拖动、四边拉伸；选中玫瑰红高亮；包含选中锚点时弱高亮提示归属 -->
      <div
        v-for="d in pageDomains"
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
          <span class="h-edge t" title="拉伸上边" @pointerdown.stop="onEdgeDown($event, d, 'top')"></span>
          <span class="h-edge b" title="拉伸下边" @pointerdown.stop="onEdgeDown($event, d, 'bottom')"></span>
          <span class="h-edge l" title="拉伸左边" @pointerdown.stop="onEdgeDown($event, d, 'left')"></span>
          <span class="h-edge r" title="拉伸右边" @pointerdown.stop="onEdgeDown($event, d, 'right')"></span>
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
      <template v-if="store.showAnchors">
        <div
          v-for="a in pageAnchors"
          :key="a.id"
          class="jp-anchor"
          :class="{
            sel: a.id === store.selectedAnchorId,
            manual: a.source === 'manual',
            base: a.domainId && store.doc.domains.find((d) => d.id === a.domainId)?.baseAnchorId === a.id,
          }"
          :style="anchorStyle(a)"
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
.jp-stage.mode-addDomain {
  cursor: crosshair;
}
.jp-stage.mode-addAnchor {
  cursor: copy;
}
.jp-stage.mode-delAnchor {
  cursor: pointer;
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
/* ---- 行域虚线框 ---- */
.jp-domain {
  position: absolute;
  border: 2px dashed rgba(37, 99, 235, 0.45);
  border-radius: 6px;
  background: rgba(37, 99, 235, 0.04);
  cursor: move;
}
/* 包含选中锚点：归属提示（弱高亮，蓝实线） */
.jp-domain.hint {
  border-style: solid;
  border-color: rgba(37, 99, 235, 0.8);
  background: rgba(37, 99, 235, 0.07);
}
/* 选中行域：玫瑰红实线 + 明显填充 + 光晕（清晰选中标识） */
.jp-domain.sel {
  border-style: solid;
  border-color: #e11d48;
  background: rgba(225, 41, 72, 0.1);
  box-shadow: 0 0 0 3px rgba(225, 41, 72, 0.22);
  z-index: 2;
}
.jp-stage.mode-addAnchor .jp-domain {
  cursor: copy;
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
/* 四边拉伸把手（选中时出现）：可见的玫瑰红条，明确可拉伸 */
.jp-domain .h-edge {
  position: absolute;
  background: transparent;
}
.jp-domain.sel .h-edge {
  background: rgba(225, 41, 72, 0.4);
  border-radius: 3px;
}
.jp-domain .h-edge.t {
  left: 8px;
  right: 8px;
  top: -5px;
  height: 10px;
  cursor: ns-resize;
}
.jp-domain .h-edge.b {
  left: 8px;
  right: 8px;
  bottom: -5px;
  height: 10px;
  cursor: ns-resize;
}
.jp-domain .h-edge.l {
  top: 8px;
  bottom: 8px;
  left: -5px;
  width: 10px;
  cursor: ew-resize;
}
.jp-domain .h-edge.r {
  top: 8px;
  bottom: 8px;
  right: -5px;
  width: 10px;
  cursor: ew-resize;
}
/* ---- 放大镜锚点：画布上只留图标，文字信息在右侧网格（解决堆叠） ---- */
.jp-anchor {
  position: absolute;
  width: 0;
  height: 0;
  cursor: grab;
  touch-action: none;
  color: var(--accent);
  filter: drop-shadow(0 1px 2.5px rgba(0, 0, 0, 0.5));
}
.jp-anchor.manual {
  color: #d97706;
}
.jp-anchor:active {
  cursor: grabbing;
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
/* 序号/标签气泡：仅选中或悬停时出现，平时画布只有图标 */
.jp-anchor .bubble {
  position: absolute;
  left: 12px;
  top: -22px;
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

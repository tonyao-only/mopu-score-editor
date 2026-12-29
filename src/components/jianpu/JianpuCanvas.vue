<script setup lang="ts">
/**
 * 简谱画布：页面图片 + 识别预览框 + 锚点覆盖层。
 * 交互：Ctrl/Alt+滚轮缩放；添加模式下点击画布落锚（按指定位置或读序插入）；
 * 拖拽锚点微调位置；点击锚点选中（详见 IB-20261229-002）。
 */
import { computed, ref, watch } from 'vue';
import { useJianpuStore } from '@/stores/jianpu';
import { META_KIND_NAMES, type JianpuMeta } from '@/domain/jianpu';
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
const seqMap = computed(() => {
  const m = new Map<string, number>();
  store.doc.anchors.forEach((a, i) => m.set(a.id, i + 1));
  return m;
});

function metaStyle(m: JianpuMeta) {
  return {
    left: m.x * 100 + '%',
    top: m.y * 100 + '%',
    width: m.w * 100 + '%',
    height: m.h * 100 + '%',
  };
}

function metaLabel(m: JianpuMeta): string {
  return META_KIND_NAMES[m.kind] + (m.text ? '：' + m.text : '');
}

function selectMeta(e: PointerEvent, id: string) {
  e.stopPropagation();
  store.selectMeta(id);
}

let dragId: string | null = null;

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
  if (!store.addMode || !page.value) return;
  const pos = stagePos(e);
  if (!pos) return;
  store.addAnchorAt(store.currentPage, pos.x, pos.y);
}

function onAnchorDown(e: PointerEvent, id: string) {
  if (store.addMode) return; // 添加模式下事件冒泡到舞台，按点击位置落锚
  e.stopPropagation();
  dragId = id;
  store.selectAnchor(id);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

function onMove(e: PointerEvent) {
  if (!dragId) return;
  const pos = stagePos(e);
  if (!pos) return;
  store.updateAnchor(dragId, { x: pos.x, y: pos.y });
}

function onUp() {
  window.removeEventListener('pointermove', onMove);
  // 兜底：识别行锚点拖拽结束后强制该行 y 一致（任何路径改动的 y 都会被归位）
  if (dragId) {
    const a = store.doc.anchors.find((e) => e.id === dragId);
    if (a && a.line >= 0) store.alignLineY(a.page, a.line);
  }
  dragId = null;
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
    // 锚点在滚动内容中的绝对坐标（stage 居中时含 offsetLeft）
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
          :class="{ sel: a.id === store.selectedAnchorId, manual: a.source === 'manual' }"
          :style="{ left: a.x * 100 + '%', top: a.y * 100 + '%' }"
          :title="`#${seqMap.get(a.id)} ${a.label || '待补'}`"
          @pointerdown="onAnchorDown($event, a.id)"
        >
          <!-- 锚点图标：纯 SVG 圆环 + 内十字，任意缩放不失真 -->
          <svg class="mag" viewBox="0 0 24 24" aria-hidden="true">
            <circle class="lens" cx="12" cy="12" r="8.2" />
            <line class="plus-v" x1="12" y1="8.2" x2="12" y2="15.8" />
            <line class="plus-h" x1="8.2" y1="12" x2="15.8" y2="12" />
          </svg>
          <div class="bubble">
            <span class="seq">{{ seqMap.get(a.id) }}</span>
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
/* ---- 放大镜锚点：画布上只留图标，文字信息在右侧表格（解决堆叠） ---- */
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
/* 序号/标签气泡：仅选中或悬停时出现，平时画布只有放大镜图标 */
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

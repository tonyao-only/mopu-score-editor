<script setup lang="ts">
/**
 * 简谱画布：页面图片 + 识别预览框 + 锚点覆盖层。
 * 交互：Ctrl/Alt+滚轮缩放；添加模式下点击画布落锚（按指定位置或读序插入）；
 * 拖拽锚点微调位置；点击锚点选中（详见 IB-20261229-002）。
 */
import { computed, ref } from 'vue';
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
          @pointerdown="onAnchorDown($event, a.id)"
        >
          <div class="tick"></div>
          <div class="tag">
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
.jp-anchor {
  position: absolute;
  transform: translateX(-50%);
  cursor: grab;
  touch-action: none;
  filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.45));
}
.jp-anchor:active {
  cursor: grabbing;
}
.jp-anchor .tick {
  width: 3px;
  height: 10px;
  margin: 0 auto;
  background: var(--accent);
  border-radius: 1.5px;
}
.jp-anchor.manual .tick {
  background: #d97706;
}
.jp-anchor.sel .tick {
  height: 16px;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.5);
}
/* 锚点标签：实心强调色胶囊，与谱面黑色数字明显区分 */
.jp-anchor .tag {
  margin-top: 1px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
  font-size: 10px;
  line-height: 15px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--accent);
  border: 1px solid rgba(255, 255, 255, 0.55);
  color: #fff;
  font-weight: 700;
}
.jp-anchor.manual .tag {
  background: #d97706;
}
.jp-anchor.sel .tag {
  outline: 2px solid rgba(37, 99, 235, 0.55);
  outline-offset: 1px;
}
.jp-anchor .seq {
  display: inline-block;
  min-width: 13px;
  padding-left: 4px;
  border-right: 1px solid rgba(255, 255, 255, 0.45);
  padding-right: 4px;
  font-size: 9px;
  font-weight: 400;
  color: rgba(255, 255, 255, 0.85);
}
.jp-anchor .lbl {
  font-weight: 700;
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

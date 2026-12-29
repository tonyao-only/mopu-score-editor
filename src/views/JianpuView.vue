<script setup lang="ts">
/**
 * 简谱识别工作台：导入 → 识别 → 锚点生成/编辑（路由 /jianpu）。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useJianpuStore } from '@/stores/jianpu';
import type { DetectLineKind } from '@/domain/jianpuDetect';
import JianpuCanvas from '@/components/jianpu/JianpuCanvas.vue';
import AnchorList from '@/components/jianpu/AnchorList.vue';

const KIND_NAMES: Record<DetectLineKind, string> = {
  note: '谱行',
  meta: '独立内容',
  text: '文本行',
};

function kindLabel(k: DetectLineKind): string {
  return KIND_NAMES[k];
}

const store = useJianpuStore();
const fileInput = ref<HTMLInputElement | null>(null);
const canvasRef = ref<InstanceType<typeof JianpuCanvas> | null>(null);
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function onFiles(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) void store.importFiles(input.files);
  input.value = '';
}

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  const id = store.selectedAnchorId;
  if (!id) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    store.deleteAnchor(id);
    return;
  }
  const dirs: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const d = dirs[e.key];
  if (d) {
    e.preventDefault();
    store.nudgeAnchor(id, d[0], d[1], e.shiftKey ? 0.01 : 0.002);
  }
}

onMounted(() => {
  // 调试/E2E 钩子：暴露 store 供自动化测试与控制台排查使用
  (window as unknown as Record<string, unknown>).__jianpu = store;
  window.addEventListener('keydown', onKey);
  store.$subscribe(() => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => store.persist(), 600);
  });
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  if (saveTimer) clearTimeout(saveTimer);
  store.persist();
});
</script>

<template>
  <div class="jianpu">
    <div class="toolbar">
      <input
        ref="fileInput"
        type="file"
        accept="image/*"
        multiple
        hidden
        @change="onFiles"
      />
      <button class="btn" type="button" @click="fileInput?.click()">导入图片</button>
      <button
        class="btn"
        type="button"
        :disabled="!store.page?.dataUrl || store.detecting"
        @click="store.detectCurrentPage()"
      >
        {{ store.detecting ? '识别中…' : '自动识别本页' }}
      </button>
      <button
        class="btn"
        :class="{ on: store.editMode === 'addAnchor' }"
        type="button"
        @click="store.setEditMode(store.editMode === 'addAnchor' ? 'none' : 'addAnchor')"
      >
        {{ store.editMode === 'addAnchor' ? '点击行域内落锚（点此取消）' : '＋锚点' }}
      </button>
      <button
        class="btn danger"
        :class="{ on: store.editMode === 'delAnchor' }"
        type="button"
        @click="store.setEditMode(store.editMode === 'delAnchor' ? 'none' : 'delAnchor')"
      >
        {{ store.editMode === 'delAnchor' ? '点击锚点删除（点此取消）' : '－锚点' }}
      </button>
      <button
        class="btn"
        :class="{ on: store.editMode === 'addDomain' }"
        type="button"
        title="行域：谱行区域虚线框，锚点编辑仅在域内生效"
        @click="store.setEditMode(store.editMode === 'addDomain' ? 'none' : 'addDomain')"
      >
        {{ store.editMode === 'addDomain' ? '点击画布新建行域（点此取消）' : '＋行域' }}
      </button>

      <span class="sep"></span>

      <button class="btn" type="button" :disabled="store.currentPage <= 0" @click="store.gotoPage(store.currentPage - 1)">‹</button>
      <span class="pager">第 {{ store.pageCount ? store.currentPage + 1 : 0 }} / {{ store.pageCount }} 页</span>
      <button class="btn" type="button" :disabled="store.currentPage >= store.pageCount - 1" @click="store.gotoPage(store.currentPage + 1)">›</button>

      <span class="sep"></span>

      <button class="btn" type="button" @click="store.setZoom(store.zoom - 0.15)">−</button>
      <span class="pager">{{ Math.round(store.zoom * 100) }}%</span>
      <button class="btn" type="button" @click="store.setZoom(store.zoom + 0.15)">＋</button>
      <button class="btn" type="button" @click="canvasRef?.fitZoom()">适应宽度</button>

      <button
        class="btn"
        :class="{ on: !store.showAnchors }"
        type="button"
        :title="store.showAnchors ? '隐藏锚点覆盖层，便于对照谱面' : '显示锚点覆盖层'"
        @click="store.showAnchors = !store.showAnchors"
      >
        {{ store.showAnchors ? '隐藏锚点' : '显示锚点' }}
      </button>

      <span class="stats">锚点 {{ store.anchorCount }} · 行域 {{ store.domainCount }} · 独立内容 {{ store.metaCount }}</span>
      <button
        class="btn"
        type="button"
        :disabled="!store.anchorCount"
        title="移除位置过近的重复锚点（多次接受识别会堆叠）"
        @click="store.removeDuplicateAnchors()"
      >清理重复</button>
      <button
        class="btn danger"
        type="button"
        :disabled="!store.page || !store.pageAnchorsCount"
        title="清空当前页全部锚点后重新识别"
        @click="store.clearPageAnchors()"
      >清空本页</button>
      <span v-if="store.lastMessage" class="msg">{{ store.lastMessage }}</span>
      <button class="btn danger" type="button" @click="store.newDoc()">新建文档</button>
    </div>

    <div v-if="store.detectedLines.length" class="detect-panel">
      <span class="dp-label">
        识别到 {{ store.detectedLines.length }} 行——谱行/独立内容已自动分类，可调整勾选：
      </span>
      <div class="line-chips">
        <label
          v-for="l in store.detectedLines"
          :key="l.index"
          class="chip"
          :class="{ on: store.selectedLines.includes(l.index), meta: l.kind === 'meta' }"
        >
          <input
            type="checkbox"
            :checked="store.selectedLines.includes(l.index)"
            @change="store.toggleLine(l.index)"
          />
          行 {{ l.index + 1 }}（{{ l.tokens.length }} 符号 · {{ kindLabel(l.kind) }}）
        </label>
      </div>
      <button
        class="btn primary"
        type="button"
        :disabled="!store.selectedLines.length"
        @click="store.acceptSelectedLines()"
      >
        生成锚点/独立内容
      </button>
      <button class="btn" type="button" @click="store.clearDetection()">忽略本次识别</button>
    </div>

    <div class="workspace">
      <JianpuCanvas ref="canvasRef" />
      <AnchorList />
    </div>
  </div>
</template>

<style scoped>
.jianpu {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.btn {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  border-radius: 6px;
  padding: 4px 10px;
  cursor: pointer;
}
.btn:hover:not(:disabled) {
  background: var(--hover);
}
.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.btn.on,
.btn.primary {
  border-color: var(--accent);
  color: var(--accent);
}
.btn.primary {
  background: var(--accent);
  color: #fff;
}
.btn.danger {
  color: #d9534f;
}
.sep {
  width: 1px;
  height: 18px;
  background: var(--border);
  margin: 0 4px;
}
.pager {
  font-size: 12px;
  color: var(--text-muted);
  min-width: 52px;
  text-align: center;
}
.stats {
  font-size: 12px;
  color: var(--text-muted);
  margin-left: 8px;
}
.msg {
  font-size: 12px;
  color: var(--accent);
  flex: 1;
  min-width: 120px;
}
.detect-panel {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--hover);
}
.dp-label {
  font-size: 12px;
  color: var(--text-muted);
}
.line-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1;
}
.chip {
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 1px 8px;
  cursor: pointer;
  background: var(--surface);
  color: var(--text);
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.chip.on {
  border-color: var(--accent);
  color: var(--accent);
}
.chip.meta.on {
  border-color: #d97706;
  color: #d97706;
}
.chip input {
  accent-color: var(--accent);
}
.workspace {
  flex: 1;
  display: flex;
  min-height: 0;
}
</style>

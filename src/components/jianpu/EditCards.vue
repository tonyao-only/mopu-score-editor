<script setup lang="ts">
/**
 * 编辑选项卡片（IB-20261229-015 ③ 重构）：锚点编辑与行域编辑统一收纳为
 * 两个互斥工作模式——锚点模式 / 域模式，同一时刻只有一个激活（也可都关闭=
 * 浏览）。只有激活模式才能选中/编辑对应对象；各模式内提供子工具与上下文操作。
 */
import { computed } from 'vue';
import { useJianpuStore } from '@/stores/jianpu';

const store = useJianpuStore();

const selDomain = computed(() =>
  store.doc.domains.find((d) => d.id === store.selectedDomainId) ?? null,
);
const selRowNo = computed(() =>
  selDomain.value
    ? store.doc.domains.findIndex((d) => d.id === selDomain.value!.id) + 1
    : 0,
);
const selCount = computed(() =>
  selDomain.value
    ? store.doc.anchors.filter((a) => a.domainId === selDomain.value!.id).length
    : 0,
);

const hint = computed(() => {
  if (store.mode === 'none') return '浏览模式：切换「锚点模式」或「域模式」开始编辑';
  if (store.mode === 'anchor') {
    if (store.anchorTool === 'add') return '在行域内连续点击落锚（工具保持选中）；点已有锚点 = 插入其后';
    if (store.anchorTool === 'del') return '连续点击锚点即删除；点「✥ 选择」退出';
    return '点选/拖拽锚点调整位置；点击行域区域可提示所属行号；右侧面板可改识别值与序号';
  }
  if (store.domainTool === 'add') return '在画布上拖拽绘制行域（可连续绘制）；点击已有行域 = 选中';
  return '点选行域：拖动移动（锚点跟随），拖四角弧形把手拉伸';
});

function toggleMode(m: 'anchor' | 'domain') {
  store.setMode(store.mode === m ? 'none' : m);
}

function reRecognize() {
  const d = selDomain.value;
  if (d) void store.recognizeDomain(d.id);
}

function fitDomain() {
  const d = selDomain.value;
  if (d) store.fitDomainToAnchors(d.id);
}

function alignDomain() {
  const d = selDomain.value;
  if (d) store.alignDomainY(d.id);
}

function removeDomain() {
  const d = selDomain.value;
  if (d) store.deleteDomain(d.id);
}

function mergeDomains() {
  store.mergeOverlappingDomains();
}
</script>

<template>
  <div class="cards">
    <div class="mode-bar">
      <button
        class="mode-btn"
        :class="{ on: store.mode === 'anchor' }"
        type="button"
        @click="toggleMode('anchor')"
      >锚点模式</button>
      <button
        class="mode-btn"
        :class="{ on: store.mode === 'domain' }"
        type="button"
        @click="toggleMode('domain')"
      >域模式</button>
      <span class="mode-hint">{{ hint }}</span>
    </div>

    <div v-if="store.mode === 'anchor'" class="tools">
      <button
        class="op"
        :class="{ on: store.anchorTool === 'select' }"
        type="button"
        @click="store.setAnchorTool('select')"
      >✥ 选择/拖拽</button>
      <button
        class="op"
        :class="{ on: store.anchorTool === 'add' }"
        type="button"
        @click="store.setAnchorTool('add')"
      >＋锚点</button>
      <button
        class="op danger"
        :class="{ on: store.anchorTool === 'del' }"
        type="button"
        @click="store.setAnchorTool('del')"
      >－锚点</button>
    </div>

    <div v-else-if="store.mode === 'domain'" class="tools">
      <button
        class="op"
        :class="{ on: store.domainTool === 'select' }"
        type="button"
        @click="store.setDomainTool('select')"
      >✥ 选择/拖拽</button>
      <button
        class="op"
        :class="{ on: store.domainTool === 'add' }"
        type="button"
        @click="store.setDomainTool('add')"
      >＋行域</button>
      <span class="vr"></span>
      <button
        class="op"
        type="button"
        :disabled="!selDomain || store.detecting"
        :title="selDomain ? '按域框裁剪重新识别谱行：拉伸域框仅用于扩充识别区域，识别完成后域框按算法规则重算（已有锚点不重建，空标签回填）' : '先选中行域'"
        @click="reRecognize"
      >{{ store.detecting ? '识别中…' : '♻ 重新识别' }}</button>
      <button
        class="op"
        type="button"
        :disabled="!selDomain"
        title="按域内锚点外接范围重算域框（收纳分离的域与锚点）"
        @click="fitDomain"
      >⌂ 域对齐锚点</button>
      <button
        class="op"
        type="button"
        :disabled="!selDomain"
        title="域内锚点 y 对齐基准（无基准取中位数）"
        @click="alignDomain"
      >↕ 对齐 y</button>
      <button
        class="op"
        type="button"
        title="合并相互重叠的重复行域（保留锚点较多的一方，成员并入、域框取并集）"
        @click="mergeDomains"
      >☰ 合并重叠域</button>
      <button
        class="op danger"
        type="button"
        :disabled="!selDomain"
        title="删除选中行域（含其锚点）"
        @click="removeDomain"
      >✕ 删除行域</button>
      <span v-if="selDomain" class="c-sel">R{{ selRowNo }} · {{ selCount }} 锚点</span>
    </div>
  </div>
</template>

<style scoped>
.cards {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--hover);
}
.mode-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mode-btn {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  border-radius: 7px;
  padding: 5px 14px;
  cursor: pointer;
}
.mode-btn:hover {
  background: var(--hover);
}
.mode-btn.on {
  border-color: var(--accent);
  color: #fff;
  background: var(--accent);
}
.mode-btn.on + .mode-btn,
.mode-btn + .mode-btn {
  margin-left: 0;
}
.mode-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin-left: 6px;
}
.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.op {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  border-radius: 6px;
  padding: 4px 10px;
  cursor: pointer;
}
.op:hover:not(:disabled) {
  background: var(--hover);
}
.op:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.op.on {
  border-color: var(--accent);
  color: var(--accent);
  background: rgba(37, 99, 235, 0.08);
}
.op.danger {
  color: #d9534f;
}
.op.danger.on {
  border-color: #d9534f;
  background: rgba(217, 83, 79, 0.08);
}
.vr {
  width: 1px;
  height: 16px;
  background: var(--border);
  margin: 0 2px;
}
.c-sel {
  font-size: 11px;
  color: #e11d48;
  font-weight: 600;
}
</style>

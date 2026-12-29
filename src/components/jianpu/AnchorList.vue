<script setup lang="ts">
/**
 * 锚点序列面板：行域分组网格（二维索引 行R-列C）+ 行域管理 + 独立内容。
 * 每格 = 锚点图标 + 位置索引 + 识别值（只读）；操作：移序/指定插入/设基准/删除。
 * 画布↔序列双向联动：选中即互跳定位（详见 IB-20261229-010）。
 */
import { computed, nextTick, ref, watch } from 'vue';
import { useJianpuStore } from '@/stores/jianpu';
import { colIndexOf, META_KIND_NAMES, type MetaKind } from '@/domain/jianpu';

const store = useJianpuStore();

const META_KINDS = Object.keys(META_KIND_NAMES) as MetaKind[];

/** 画布 → 序列联动：选中锚点变化时滚动到对应网格 */
watch(
  () => store.selectedAnchorId,
  (id) => {
    if (!id) return;
    nextTick(() => {
      document
        .getElementById(`al-cell-${id}`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  },
);

interface Row {
  id: string;
  /** 位置索引：域内列序（1 起）；未入域为 -1（显示全局序号） */
  col: number;
  page: number;
  line: number;
  domainId: string | null;
  label: string;
  source: 'auto' | 'manual';
  isBase: boolean;
}

interface Group {
  key: string;
  title: string;
  domainId: string | null;
  page: number;
  line: number;
  rows: Row[];
}

const groups = computed<Group[]>(() => {
  const out: Group[] = [];
  const seen = new Set<string>();
  const rowOf = (domainId: string | null): number => {
    if (!domainId) return -1;
    return store.doc.domains.findIndex((d) => d.id === domainId) + 1;
  };
  const push = (a: (typeof store.doc.anchors)[number]) => {
    const key = a.domainId ?? `raw-${a.page}:${a.line}`;
    let g = out.find((e) => e.key === key);
    if (!g) {
      g = {
        key,
        title:
          a.domainId != null
            ? `行域 R${rowOf(a.domainId)} · 第 ${a.page + 1} 页`
            : `未入域 · 第 ${a.page + 1} 页${a.line >= 0 ? ` · 识别行 ${a.line + 1}` : ''}`,
        domainId: a.domainId,
        page: a.page,
        line: a.line,
        rows: [],
      };
      out.push(g);
    }
    const dom = a.domainId
      ? store.doc.domains.find((d) => d.id === a.domainId)
      : null;
    g.rows.push({
      id: a.id,
      col: colIndexOf(store.doc, a.id),
      page: a.page,
      line: a.line,
      domainId: a.domainId,
      label: a.label,
      source: a.source,
      isBase: !!dom && dom.baseAnchorId === a.id,
    });
    seen.add(key);
  };
  store.doc.anchors.forEach((a) => push(a));
  return out;
});

/** 行域管理列表 */
const domainsView = computed(() =>
  store.doc.domains.map((d, i) => ({
    id: d.id,
    row: i + 1,
    page: d.page,
    count: store.doc.anchors.filter((a) => a.domainId === d.id).length,
    hasBase: !!d.baseAnchorId,
  })),
);

const batchKey = ref<string | null>(null);
const batchText = ref('');

function selectRow(r: Row) {
  if (r.page !== store.currentPage) store.gotoPage(r.page);
  store.selectAnchor(r.id);
  store.setEditMode('none');
}

function toggleBatch(key: string) {
  if (batchKey.value === key) {
    batchKey.value = null;
  } else {
    batchKey.value = key;
    batchText.value = '';
  }
}

function applyBatch(g: Group) {
  if (g.domainId) store.assignDomainText(g.domainId, batchText.value);
  else store.assignGroupText(g.page, g.line, batchText.value);
  batchKey.value = null;
  batchText.value = '';
}

function insertAfter(r: Row) {
  store.setPendingAfter(r.id);
}

function remove(r: Row) {
  store.deleteAnchor(r.id);
}

function setBase(r: Row) {
  store.setDomainBase(r.id);
}

function selectDomain(id: string) {
  const d = store.doc.domains.find((e) => e.id === id);
  if (d && d.page !== store.currentPage) store.gotoPage(d.page);
  store.selectDomain(id);
  store.setEditMode('none');
}

function deleteDomain(id: string) {
  store.deleteDomain(id);
}

/** 面板宽度拖拽（记忆到 localStorage） */
const LS_WIDTH_KEY = 'score-editor:al-width';
const panelWidth = ref(
  Math.min(560, Math.max(220, Number(localStorage.getItem(LS_WIDTH_KEY)) || 300)),
);

function onResizeDown(e: PointerEvent) {
  e.preventDefault();
  const startX = e.clientX;
  const startW = panelWidth.value;
  const move = (ev: PointerEvent) => {
    panelWidth.value = Math.min(560, Math.max(220, startW + (startX - ev.clientX)));
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    try {
      localStorage.setItem(LS_WIDTH_KEY, String(panelWidth.value));
    } catch { /* 忽略 */ }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
</script>

<template>
  <aside class="anchor-list" :style="{ width: panelWidth + 'px' }">
    <div class="resizer" title="拖拽调整面板宽度" @pointerdown="onResizeDown"></div>
    <div class="al-head">
      锚点序列（共 {{ store.anchorCount }}）
      <span v-if="store.pendingAfterId" class="pending-tip">指定插入模式</span>
    </div>
    <p v-if="!groups.length" class="al-empty">
      暂无锚点：导入图片后「自动识别本页」（自动生成行域），或「＋行域」→「＋锚点」手动构建。
    </p>

    <!-- 行域管理：新增/删除/选中；锚点编辑仅在域内生效 -->
    <div v-if="store.doc.domains.length" class="domain-sec">
      <div class="ds-head">行域（{{ store.domainCount }}）</div>
      <div
        v-for="d in domainsView"
        :key="d.id"
        class="domain-row"
        :class="{ sel: d.id === store.selectedDomainId }"
        @click="selectDomain(d.id)"
      >
        <span class="d-name">R{{ d.row }}</span>
        <span class="d-info">第 {{ d.page + 1 }} 页 · {{ d.count }} 锚点{{ d.hasBase ? ' · 已设基准' : '' }}</span>
        <span class="ops" @click.stop>
          <button
            class="mini danger"
            type="button"
            title="删除行域（含其锚点）"
            @click="deleteDomain(d.id)"
          >✕</button>
        </span>
      </div>
    </div>

    <!-- 独立内容（调号/拍号/速度等，不参与锚点序列） -->
    <div v-if="store.doc.metas.length" class="meta-sec">
      <div class="ms-head">独立内容（{{ store.metaCount }}）</div>
      <div
        v-for="m in store.doc.metas"
        :key="m.id"
        class="meta-row"
        :class="{ sel: m.id === store.selectedMetaId }"
        @click="store.selectMeta(m.id)"
      >
        <select
          class="m-kind"
          :value="m.kind"
          :title="'内容类型'"
          @click.stop
          @change="store.updateMeta(m.id, { kind: ($event.target as HTMLSelectElement).value as MetaKind })"
        >
          <option v-for="k in META_KINDS" :key="k" :value="k">{{ META_KIND_NAMES[k] }}</option>
        </select>
        <input
          class="m-text"
          :value="m.text"
          :placeholder="META_KIND_NAMES[m.kind] + '内容，如 1=A'"
          @click.stop
          @input="store.updateMeta(m.id, { text: ($event.target as HTMLInputElement).value })"
        />
        <span class="ops" @click.stop>
          <button
            class="mini danger"
            type="button"
            title="删除独立内容"
            @click="store.deleteMeta(m.id)"
          >✕</button>
        </span>
      </div>
    </div>

    <div v-for="g in groups" :key="g.key" class="group">
      <div class="g-head">
        <span class="g-title">{{ g.title }}</span>
        <span class="g-count">{{ g.rows.length }}</span>
        <button class="mini" type="button" @click="toggleBatch(g.key)">批量赋值</button>
      </div>
      <div v-if="batchKey === g.key" class="batch">
        <textarea
          v-model="batchText"
          rows="2"
          placeholder="粘贴该行音符文本，空格分隔，如：6· 1 2 3 2 2 5"
        ></textarea>
        <button class="mini primary" type="button" @click="applyBatch(g)">按序应用</button>
      </div>
      <!-- 网格：每格 = 锚点图标 + 二维位置索引 + 识别值（只读） -->
      <div class="agrid">
        <div
          v-for="r in g.rows"
          :id="`al-cell-${r.id}`"
          :key="r.id"
          class="cell"
          :class="{ sel: r.id === store.selectedAnchorId }"
          :title="`位置 ${r.col >= 0 ? `R${g.title.match(/R(\d+)/)?.[1] ?? '?'}` : '#'}-${r.col >= 0 ? r.col : ''} · ${r.isBase ? '基准锚点 · ' : ''}${r.source === 'manual' ? '手动' : '自动识别'}`"
          @click="selectRow(r)"
        >
          <div class="cell-top">
            <span class="ic" :class="{ manual: r.source === 'manual' }">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle class="lens" cx="12" cy="12" r="8.2" />
                <line class="plus-v" x1="12" y1="8.2" x2="12" y2="15.8" />
                <line class="plus-h" x1="8.2" y1="12" x2="15.8" y2="12" />
              </svg>
            </span>
            <span class="seq">{{ r.col >= 0 ? r.col : store.doc.anchors.findIndex((e) => e.id === r.id) + 1 }}</span>
            <span v-if="r.isBase" class="base-mark" title="基准锚点：决定域内所有锚点 y">基</span>
          </div>
          <span class="label" :class="{ empty: !r.label }">{{ r.label || (r.source === 'auto' ? '待补' : '手动') }}</span>
          <span class="ops" @click.stop>
            <button class="mini" type="button" title="序列前移一位" @click="store.moveAnchorUp(r.id)">↑</button>
            <button class="mini" type="button" title="序列后移一位" @click="store.moveAnchorDown(r.id)">↓</button>
            <button class="mini" type="button" title="在此锚点之后插入新锚点" @click="insertAfter(r)">⤵</button>
            <button
              v-if="r.domainId"
              class="mini base"
              type="button"
              title="设为基准锚点（域内所有锚点 y 对齐到它）"
              @click="setBase(r)"
            >⌖</button>
            <button class="mini danger" type="button" title="删除锚点" @click="remove(r)">✕</button>
          </span>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.anchor-list {
  flex-shrink: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
  overflow: auto;
  display: flex;
  flex-direction: column;
  position: relative;
}
/* 左缘拉伸手柄：拖拽调整面板宽度 */
.resizer {
  position: absolute;
  left: -3px;
  top: 0;
  bottom: 0;
  width: 7px;
  cursor: col-resize;
  z-index: 5;
}
.resizer:hover {
  background: rgba(37, 99, 235, 0.25);
}
.al-head {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 10px 12px;
  font-weight: 600;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  display: flex;
  align-items: center;
  gap: 8px;
}
.pending-tip {
  font-size: 11px;
  color: #fff;
  background: var(--accent);
  border-radius: 8px;
  padding: 1px 8px;
}
.al-empty {
  padding: 16px 12px;
  color: var(--text-muted);
  font-size: 13px;
}
/* ---- 行域管理 ---- */
.domain-sec {
  border-bottom: 1px solid var(--border);
  background: rgba(37, 99, 235, 0.04);
}
.ds-head {
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
}
.domain-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  cursor: pointer;
  font-size: 12px;
}
.domain-row:hover {
  background: var(--hover);
}
.domain-row.sel {
  background: var(--hover);
  box-shadow: inset 2px 0 0 var(--accent);
}
.d-name {
  font-weight: 700;
  color: var(--accent);
  min-width: 26px;
}
.d-info {
  flex: 1;
  color: var(--text-muted);
}
/* ---- 独立内容 ---- */
.meta-sec {
  border-bottom: 1px solid var(--border);
  background: rgba(217, 119, 6, 0.05);
}
.ms-head {
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 600;
  color: #d97706;
}
.meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  cursor: pointer;
}
.meta-row:hover {
  background: var(--hover);
}
.meta-row.sel {
  background: var(--hover);
  box-shadow: inset 2px 0 0 #d97706;
}
.m-kind {
  flex-shrink: 0;
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text);
  padding: 1px 2px;
}
.m-text {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text);
  padding: 2px 6px;
  border-radius: 5px;
}
.m-text:focus {
  outline: none;
  border-color: #d97706;
  background: var(--bg);
}
.group {
  border-bottom: 1px solid var(--border);
}
.g-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  background: var(--hover);
  font-size: 12px;
  color: var(--text-muted);
}
.g-title {
  flex: 1;
}
.g-count {
  font-size: 11px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0 7px;
}
.mini {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 10px;
  border-radius: 4px;
  padding: 0 4px;
  cursor: pointer;
  line-height: 15px;
}
.mini:hover {
  background: var(--hover);
}
.mini.primary {
  border-color: var(--accent);
  color: var(--accent);
}
.mini.base {
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 700;
}
.mini.danger {
  color: #d9534f;
}
.batch {
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.batch textarea {
  width: 100%;
  resize: vertical;
  font: inherit;
  font-size: 12px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text);
}
/* ---- 锚点网格 ---- */
.agrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(58px, 1fr));
  gap: 5px;
  padding: 8px 10px;
}
.cell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 4px 2px 3px;
  border: 1px solid var(--border);
  border-radius: 7px;
  cursor: pointer;
  background: var(--bg);
}
.cell:hover {
  border-color: var(--accent);
}
.cell.sel {
  border-color: #e11d48; /* 玫瑰红：与画布选中锚点一致 */
  box-shadow: 0 0 0 1.5px #e11d48;
  background: var(--hover);
}
.cell-top {
  display: flex;
  align-items: center;
  gap: 3px;
}
/* 格内图标：与画布锚点同款 SVG（圆环+内十字），一一对应 */
.ic {
  display: inline-flex;
  color: var(--accent);
}
.ic.manual {
  color: #d97706;
}
.ic svg {
  width: 14px;
  height: 14px;
  overflow: visible;
}
.ic .lens {
  fill: rgba(37, 99, 235, 0.1);
  stroke: currentColor;
  stroke-width: 2.8;
}
.ic.manual .lens {
  fill: rgba(217, 119, 6, 0.12);
}
.ic .plus-v,
.ic .plus-h {
  stroke: currentColor;
  stroke-width: 2.6;
  stroke-linecap: round;
}
.seq {
  font-size: 10px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.base-mark {
  font-size: 9px;
  line-height: 13px;
  padding: 0 3px;
  border-radius: 4px;
  background: var(--accent);
  color: #fff;
}
.label {
  width: 100%;
  text-align: center;
  font-size: 13px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 18px;
}
.label.empty {
  color: var(--text-muted);
  font-size: 11px;
}
/* 操作按钮：悬停浮层覆盖格顶 */
.ops {
  position: absolute;
  inset: 0 0 auto 0;
  display: none;
  justify-content: center;
  flex-wrap: wrap;
  gap: 2px;
  padding: 1px 0;
  background: color-mix(in srgb, var(--surface) 88%, transparent);
  border-radius: 7px 7px 0 0;
  z-index: 2;
}
.cell:hover .ops {
  display: flex;
}
</style>

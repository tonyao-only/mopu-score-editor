<script setup lang="ts">
/**
 * 锚点列表编辑器：按序展示（序号 = 规范序列位次），支持改标签、
 * 序列前移/后移、指定其后插入、删除；分组支持行文本批量赋值。
 */
import { computed, ref } from 'vue';
import { useJianpuStore } from '@/stores/jianpu';
import { META_KIND_NAMES, type MetaKind } from '@/domain/jianpu';

const store = useJianpuStore();

const META_KINDS = Object.keys(META_KIND_NAMES) as MetaKind[];

interface Row {
  id: string;
  seq: number;
  page: number;
  line: number;
  label: string;
  source: 'auto' | 'manual';
  x: number;
  y: number;
}

interface Group {
  key: string;
  page: number;
  line: number;
  rows: Row[];
}

const groups = computed<Group[]>(() => {
  const out: Group[] = [];
  let cur: Group | null = null;
  store.doc.anchors.forEach((a, i) => {
    const key = `${a.page}:${a.line}`;
    if (!cur || cur.key !== key) {
      cur = {
        key,
        page: a.page,
        line: a.line,
        rows: [],
      };
      out.push(cur);
    }
    cur.rows.push({
      id: a.id,
      seq: i + 1,
      page: a.page,
      line: a.line,
      label: a.label,
      source: a.source,
      x: a.x,
      y: a.y,
    });
  });
  return out;
});

const batchKey = ref<string | null>(null);
const batchText = ref('');

function groupTitle(g: Group): string {
  const lineName = g.line >= 0 ? `识别行 ${g.line + 1}` : '手动锚点';
  return `第 ${g.page + 1} 页 · ${lineName}`;
}

function selectRow(r: Row) {
  if (r.page !== store.currentPage) store.gotoPage(r.page);
  store.selectAnchor(r.id);
  store.setAddMode(false);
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
  store.assignGroupText(g.page, g.line, batchText.value);
  batchKey.value = null;
  batchText.value = '';
}

function insertAfter(r: Row) {
  store.setPendingAfter(r.id);
}

function remove(r: Row) {
  store.deleteAnchor(r.id);
}

/** 位置数值（页内百分比，1 位小数）——与画布锚点一一对应 */
function fmtPos(v: number): string {
  return (v * 100).toFixed(1);
}

function selectMeta(id: string) {
  const m = store.doc.metas.find((e) => e.id === id);
  if (m && m.page !== store.currentPage) store.gotoPage(m.page);
  store.selectMeta(id);
  store.setAddMode(false);
}
</script>

<template>
  <aside class="anchor-list">
    <div class="al-head">
      锚点序列（共 {{ store.anchorCount }}）
      <span v-if="store.pendingAfterId" class="pending-tip">指定插入模式</span>
    </div>
    <p v-if="!groups.length" class="al-empty">
      暂无锚点：导入图片后「自动识别本页」，或开启「添加锚点」手动放置。
    </p>

    <!-- 独立内容（调号/拍号/速度等，不参与锚点序列） -->
    <div v-if="store.doc.metas.length" class="meta-sec">
      <div class="ms-head">独立内容（{{ store.metaCount }}）</div>
      <div
        v-for="m in store.doc.metas"
        :key="m.id"
        class="meta-row"
        :class="{ sel: m.id === store.selectedMetaId }"
        @click="selectMeta(m.id)"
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
        <span class="g-title">{{ groupTitle(g) }}</span>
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
      <!-- 表格：锚点图标+序号 | 位置 x/y | 识别值 | 操作 -->
      <table class="tbl">
        <thead>
          <tr>
            <th class="c-ic">锚点</th>
            <th class="c-pos">位置 x/y%</th>
            <th class="c-lbl">识别值</th>
            <th class="c-ops"></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in g.rows"
            :key="r.id"
            class="trow"
            :class="{ sel: r.id === store.selectedAnchorId }"
            @click="selectRow(r)"
          >
            <td class="c-ic">
              <span class="ic" :class="{ manual: r.source === 'manual' }">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <g transform="rotate(-14 12 12)">
                    <circle class="lens" cx="10" cy="10" r="6.5" />
                    <line class="plus-v" x1="10" y1="7" x2="10" y2="13" />
                    <line class="plus-h" x1="7" y1="10" x2="13" y2="10" />
                    <line class="handle" x1="15.2" y1="15.2" x2="20.6" y2="20.6" />
                  </g>
                </svg>
              </span>
              <span class="seq">{{ r.seq }}</span>
            </td>
            <td class="c-pos mono">{{ fmtPos(r.x) }} / {{ fmtPos(r.y) }}</td>
            <td class="c-lbl">
              <input
                class="label"
                :value="r.label"
                :placeholder="r.source === 'auto' ? '待补' : '手动'"
                @click.stop
                @input="store.updateAnchor(r.id, { label: ($event.target as HTMLInputElement).value })"
              />
            </td>
            <td class="c-ops">
              <span class="ops" @click.stop>
                <button class="mini" type="button" title="序列前移一位" @click="store.moveAnchorUp(r.id)">↑</button>
                <button class="mini" type="button" title="序列后移一位" @click="store.moveAnchorDown(r.id)">↓</button>
                <button class="mini" type="button" title="在此锚点之后插入新锚点" @click="insertAfter(r)">⤵</button>
                <button class="mini danger" type="button" title="删除锚点" @click="remove(r)">✕</button>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </aside>
</template>

<style scoped>
.anchor-list {
  width: 300px;
  flex-shrink: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
  overflow: auto;
  display: flex;
  flex-direction: column;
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
.meta-row .ops {
  display: flex;
  gap: 3px;
  opacity: 0;
  transition: opacity 0.12s;
}
.meta-row:hover .ops,
.meta-row.sel .ops {
  opacity: 1;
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
  font-size: 11px;
  border-radius: 5px;
  padding: 1px 6px;
  cursor: pointer;
}
.mini:hover {
  background: var(--hover);
}
.mini.primary {
  border-color: var(--accent);
  color: var(--accent);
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
/* ---- 锚点表格 ---- */
.tbl {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.tbl th {
  position: sticky;
  top: 0;
  text-align: left;
  font-weight: 500;
  font-size: 11px;
  color: var(--text-muted);
  padding: 4px 6px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  white-space: nowrap;
}
.trow {
  cursor: pointer;
}
.trow td {
  padding: 3px 6px;
  border-bottom: 1px solid var(--border);
}
.trow:hover {
  background: var(--hover);
}
.trow.sel {
  background: var(--hover);
  box-shadow: inset 2px 0 0 var(--accent);
}
.c-ic {
  white-space: nowrap;
}
/* 行内放大镜图标：与画布锚点同款 SVG，保证对应关系直观 */
.ic {
  display: inline-flex;
  vertical-align: middle;
  color: var(--accent);
}
.ic.manual {
  color: #d97706;
}
.ic svg {
  width: 15px;
  height: 15px;
  overflow: visible;
}
.ic .lens {
  fill: rgba(37, 99, 235, 0.12);
  stroke: currentColor;
  stroke-width: 2.6;
}
.ic.manual .lens {
  fill: rgba(217, 119, 6, 0.14);
}
.ic .plus-v,
.ic .plus-h {
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
}
.ic .handle {
  stroke: currentColor;
  stroke-width: 3.4;
  stroke-linecap: round;
}
.tbl .seq {
  margin-left: 3px;
  font-size: 11px;
  color: var(--text-muted);
}
.c-pos {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.mono {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
  color: var(--text-muted);
}
.c-lbl {
  width: 100%;
}
.label {
  width: 100%;
  min-width: 0;
  font-size: 13px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text);
  padding: 2px 6px;
  border-radius: 5px;
}
.label:focus {
  outline: none;
  border-color: var(--accent);
  background: var(--bg);
}
.c-ops {
  white-space: nowrap;
  text-align: right;
}
.ops {
  display: flex;
  gap: 3px;
  opacity: 0;
  transition: opacity 0.12s;
  justify-content: flex-end;
}
.trow:hover .ops,
.trow.sel .ops {
  opacity: 1;
}
</style>

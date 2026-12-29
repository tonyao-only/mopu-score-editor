<script setup lang="ts">
/**
 * 简谱草稿面板：锚点序列 → DSL 风格草稿文本（只读）。
 * 纯派生视图（computed 自 store.doc），不持有状态；复制到剪贴板供外部使用。
 */
import { computed, ref } from 'vue';
import { useJianpuStore } from '@/stores/jianpu';
import { draftToText, generateDraft } from '@/domain/jianpuGen';

const store = useJianpuStore();

const draft = computed(() => generateDraft(store.doc));
const text = computed(() => draftToText(draft.value));
const copied = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

async function copy() {
  try {
    await navigator.clipboard.writeText(text.value);
    copied.value = true;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied.value = false), 1500);
  } catch {
    store.lastMessage = '复制失败：浏览器剪贴板不可用';
  }
}
</script>

<template>
  <div class="draft-panel">
    <div class="dp-head">
      <span class="dp-title">
        简谱草稿——锚点 {{ draft.total }} 个：待补 {{ draft.missing }} · 异常
        {{ draft.invalid }} · 休止 {{ draft.rests }}（? = 待补标签）
      </span>
      <button class="btn" type="button" @click="copy">
        {{ copied ? '已复制 ✓' : '复制草稿' }}
      </button>
    </div>
    <textarea class="dp-text" readonly :value="text" rows="10" spellcheck="false"></textarea>
  </div>
</template>

<style scoped>
.draft-panel {
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--hover);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dp-title {
  font-size: 12px;
  color: var(--text-muted);
}
.btn {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  border-radius: 6px;
  padding: 3px 10px;
  cursor: pointer;
}
.btn:hover {
  background: var(--hover);
}
.dp-text {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 10px;
  resize: vertical;
  white-space: pre;
}
</style>

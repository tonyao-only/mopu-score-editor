<script setup lang="ts">
import { useUiStore } from '@/stores/ui';

const ui = useUiStore();
</script>

<template>
  <div class="home">
    <aside v-if="!ui.sidebarCollapsed" class="home-side">
      <div class="side-placeholder">功能面板（待实现）</div>
    </aside>
    <section class="home-body">
      <h1>乐谱编辑器</h1>
      <p>项目骨架已就绪：请按 <code>ITERATION_BUS.md</code> 登记任务后开始开发。</p>
    </section>
  </div>
</template>

<style scoped>
.home {
  display: flex;
  height: 100%;
}
.home-side {
  width: 240px;
  border-right: 1px solid var(--border);
  background: var(--surface);
  padding: 12px;
}
.side-placeholder {
  color: var(--text-muted);
  font-size: 13px;
}
.home-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text);
}
.home-body h1 {
  font-size: 22px;
}
.home-body code {
  background: var(--hover);
  padding: 2px 6px;
  border-radius: 4px;
}
</style>

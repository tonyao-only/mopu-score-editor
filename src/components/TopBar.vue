<script setup lang="ts">
import { useUiStore } from '@/stores/ui';
import { APP_VERSION } from '@/domain/types';

const ui = useUiStore();
</script>

<template>
  <header class="topbar">
    <button class="tb-btn" type="button" @click="ui.toggleSidebar()">
      ☰
    </button>
    <span class="tb-title">乐谱编辑器</span>
    <nav class="tb-nav">
      <RouterLink to="/" class="tb-link">首页</RouterLink>
      <RouterLink to="/jianpu" class="tb-link">简谱识别</RouterLink>
    </nav>
    <span class="tb-version">v{{ APP_VERSION }}</span>
  </header>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 44px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.tb-btn {
  border: none;
  background: transparent;
  font-size: 16px;
  cursor: pointer;
  color: var(--text);
  padding: 4px 8px;
  border-radius: 6px;
}
.tb-btn:hover {
  background: var(--hover);
}
.tb-title {
  font-weight: 600;
  color: var(--text);
}
.tb-nav {
  display: flex;
  gap: 4px;
  margin-left: 8px;
}
.tb-link {
  font-size: 13px;
  color: var(--text-muted);
  text-decoration: none;
  padding: 3px 10px;
  border-radius: 6px;
}
.tb-link:hover {
  background: var(--hover);
  color: var(--text);
}
.tb-link.router-link-active {
  color: var(--accent);
  background: var(--hover);
}
.tb-version {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-muted);
}
</style>

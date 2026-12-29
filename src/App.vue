<script setup lang="ts">
import TopBar from '@/components/TopBar.vue';
</script>

<template>
  <div class="app-shell">
    <TopBar />
    <main class="app-main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
}
.app-main {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
</style>

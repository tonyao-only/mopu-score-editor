import { defineStore } from 'pinia';

/**
 * UI 全局状态 —— 唯一装配点 App.vue 与各组件共用（总线契约：改名/删除现有字段需总线登记）
 */
export const useUiStore = defineStore('ui', {
  state: () => ({
    /** 侧栏是否收起 */
    sidebarCollapsed: false,
  }),
  actions: {
    toggleSidebar() {
      this.sidebarCollapsed = !this.sidebarCollapsed;
    },
  },
});

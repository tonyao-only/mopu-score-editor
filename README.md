# 乐谱编辑器（score-editor）

全新开发的乐谱批注与曲式分析编辑器。**当前仅含项目骨架**，尚未实现任何业务功能。

## 技术栈（骨架阶段）

- Vue 3 + TypeScript + Vite
- vue-router（路由）、pinia（全局状态）
- 桌面壳（Tauri 2）待 Rust 工具链就绪后接入

## 快速开始

```bash
npm install     # 安装依赖
npm run dev     # 开发调试（http://localhost:5173）
npm run build   # 类型检查 + 构建产物
npm run preview # 预览构建产物
```

## 协作规范

- **任何人开发前必读**：[ITERATION_BUS.md](./ITERATION_BUS.md)（迭代总线与装配契约）
- **新成员入门**：[CONTRIBUTING.md](./CONTRIBUTING.md)（权限、克隆、SSH 配置、开发流程）

## 目录职责

| 目录 | 职责 |
| --- | --- |
| `src/domain/` | 纯逻辑与全局类型（无 UI 依赖），`types.ts` 为共享核心 |
| `src/stores/` | pinia 全局状态（`ui.ts` 等） |
| `src/components/` | 可复用视图组件（一文件一组件，props/emits 通信） |
| `src/views/` | 路由页面 |
| `src/router/` | 路由注册 |
| `src/styles/` | 全局主题变量（只加不改） |
| `src/workers/` | Web Worker（预留） |
| `src/engine/` | 领域引擎（预留） |
| `src/platform/` | 平台适配层（预留，Web/Tauri 差异封装） |

# 项目迭代总线（团队协作说明）

> 本文件是团队协作的**唯一事实源**：任何成员开发功能/界面之前，必须先在文末「总线记录」登记；完成后更新状态。
> 目的：让每个人的产出都能顺畅组装——接口提前约定、改动范围提前圈定、冲突提前暴露。
>
> 当前状态：**尚未开发任何功能**。目录级装配契约将在项目骨架首次提交后补充到第三节。

---

## 一、分支与提交工作流

| 分支 | 用途 | 规则 |
| --- | --- | --- |
| `main` | 稳定发布线 | 只接受 PR 合入，始终保持可构建、可运行 |
| `dev` | 集成线 | 各成员功能先合入 dev 做拼装验证，验证通过再 PR 到 main |
| `feature/<模块>-<功能名>` | 个人开发 | 例：`feature/ui-shell`、`feature/pdf-import` |

- 开发前：`git fetch && git switch dev && git switch -c feature/xxx`，保证基于最新 dev。
- 提交信息：`<模块>: <一句话说明>`（如 `ui: 新增顶栏组件`）。
- 合并前必须：构建通过 + 手动冒烟（应用可启动、核心流程可用）。

## 二、记录格式与登记铁律

每条记录包含：

| 字段 | 说明 |
| --- | --- |
| ID | `IB-YYYYMMDD-NNN`（当天序号，从 001 起） |
| 成员 | GitHub 用户名 |
| 状态 | `planning`（计划中）/ `active`（开发中）/ `done`（完成）/ `dropped`（放弃） |
| 任务 | 一句话说明 |
| 计划改动 | 预计新增/修改的文件与目录（精确到模块级） |
| 对外接口 | 新增/变更的 props、emits、全局状态字段、导出类型/函数、数据格式 |
| 交接 | 其他人需要注意什么（迁移点、兼容性、遗留项） |

**铁律**：
1. 先登记 `planning` 再写代码；状态变更当天更新。
2. 「对外接口」是组装的关键——**你改了别人可能消费的东西，必须写清楚**。
3. 与他人「计划改动」重叠时，先在表中互相 @，协商边界后再动手。

## 三、装配契约

> 通用原则 + 骨架实际目录契约（随骨架提交 IB-20261229-001 生效）。

### 3.1 通用原则
- **共享核心文件受保护**：全局类型、全局状态、数据格式定义等被多模块消费的文件，改名/删除前必须总线登记并全仓搜索引用。
- **新增优先于修改**：新功能尽量以自包含的新文件实现，通过明确的入参/出参（props/emits、导出函数）接入，不直接改他人组件。
- **唯一装配点**：页面结构、弹窗、全局入口集中在 `src/App.vue` 注册，业务组件内不得自建全局 UI。
- **数据格式向后兼容**：持久化格式升级必须保证旧数据可打开，格式文档与代码同 PR 更新。
- **统一基础设施**：弹窗、提示、图标、主题变量等使用项目统一封装，禁止各自引入第三方替代品。
- **版本规则**：功能合入 dev 时递增末位，合入 main 时由维护者统一提升。

### 3.2 目录职责与改动约束
| 目录/文件 | 职责 | 约束 |
| --- | --- | --- |
| `src/domain/types.ts` | 全局类型与 `APP_VERSION` | 共享核心。新增可以；**改名/删除前必须总线登记 + 全仓搜索** |
| `src/domain/` 其余 | 纯逻辑引擎，禁止 import UI 组件 | 新增模块自包含 |
| `src/stores/` | pinia 全局状态（现 `ui.ts`） | 新增 state/action 可以；改名/删除现有字段需总线登记 |
| `src/App.vue` | 唯一装配点：布局壳 + 全局入口 | 所有新弹窗/全局 UI 在此注册 |
| `src/router/index.ts` | 路由注册 | 新页面在此加路由，勿自建 router 实例 |
| `src/components/` | 可复用组件，一文件一组件 | 通过 props/emits 通信，不直接改他人组件 |
| `src/views/` | 路由页面 | 页面级逻辑可内聚，跨页复用提升到 components |
| `src/styles/main.css` | 全局主题变量 | **只加不改现有变量名**；组件私有样式用 `<style scoped>` |
| `src/workers/`、`src/engine/`、`src/platform/` | 预留：Worker / 领域引擎 / Web-Tauri 适配 | 首次使用时在总线登记协议与接口 |

### 3.3 技术栈基线
- Vue 3 + TypeScript（strict）+ Vite 7 + vue-router + pinia；`npm run build` = `vue-tsc -b && vite build`，类型错误即构建失败。
- 桌面壳规划 Tauri 2（Rust 工具链未就绪，接入前总线登记）。

## 四、冲突高发区

1. `src/domain/types.ts` —— 全局类型，几乎所有模块消费。
2. `src/stores/ui.ts` —— 全局 UI 状态。
3. `src/App.vue` 与 `src/components/TopBar.vue` —— 所有入口汇合。
4. `src/styles/main.css` —— 全局主题变量。
5. `src/router/index.ts` —— 路由注册。

---

## 总线记录

> 从零开始；第一条记录自 `IB-<今日日期>-001` 起。

| ID | 日期 | 成员 | 状态 | 任务 | 计划改动 | 对外接口 | 交接 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| IB-20261229-007 | 2026-12-29 | workbuddy | done | 锚点视觉与列表重构 | ①锚点改纯 SVG 放大镜图标（圆环+内十字+rotate(-14°)倾斜手柄），画布只留图标、选中/悬停才显序号气泡，解决堆叠；②右侧列表改表格：锚点图标+序号 / 位置 x/y%（与画布对应）/ 识别值可编辑 / 操作列。 | DetectResultLine/JianpuDoc 无变化；仅组件层。 | 无待办 |
| IB-20261229-008 | 2026-12-29 | workbuddy | done | 锚点对齐与网格化 | ①图标去手柄（圆环+内十字），缩小并中心精确对齐数字（y=数字垂直中心）；②同行锚点 y 一致性约束（中位数锁定，拖拽仅调 x）；③锚点序列改网格布局（图标+序号+识别值/格）。 | store 新增 alignLineY/lineCanonicalY；锚点 y 语义变更为数字中心，旧数据需清空重识别。 | 无待办 |
| IB-20261229-009 | 2026-12-29 | workbuddy | done | 联动与视觉增强 | ①图标取消倾斜；②选中锚点玫瑰红（画布+网格一致）；③画布↔序列双向联动定位（选中即互跳滚动）；④右侧面板宽度可拖拽拉伸（localStorage 记忆）。另修：store 接入 acceptHMRUpdate（拖拽 y 锁定热更新不生效根因）+ 拖拽结束兜底 alignLineY。 | 组件层；store 热更新机制修复。 | 无待办 |
| IB-20261229-010 | 2026-12-29 | workbuddy | done | 行域模型与二维索引 | ①锚点位置索引改二维（行域 R + 域内列 C），插入/删除只影响同域列序；②JianpuRowDomain（虚线框，拖动+四边拉伸+删除，删除含域内锚点）；③画布编辑模式 none/addAnchor/delAnchor/addDomain：域内落锚（点已有锚点=插入其后）、点选删除、点击新建域；④基准锚点（⌖）决定域内所有锚点 y，拖基准全域跟随；⑤accept 自动建域（同页 y 近复用），旧数据 loadDoc 迁移自动生成域。实测反馈修复（commit ff56b24）：锚点拖拽受行域约束（x 锁域内 0.6% 边距、y 锁基准，updateAnchor 数据层兜底）；选中域玫瑰红强标识（实线+填充+光晕+标签变色）+ 含选中锚点的域弱高亮 + 拉伸把手可见化；行域拖拽卡顿修复（idxLabel 每锚点 O(n log n)→posMaps 一次缓存；拖拽改本地状态+rAF 节流，pointerup 一次性提交）。 | JianpuDoc.domains 新增；JianpuAnchor.domainId 新增（迁移补齐）；cmpReadingDoc 读序=页→域序→域内x；面板网格显示列序+基准标记+行域管理区；store 动作：addDomainAt/updateDomainRect/deleteDomain/selectDomain/setDomainBase/alignDomainY/assignDomainText。 | 无待办 |
| IB-20261229-006 | 2026-12-29 | tonyao-only | done | 针对印刷谱（JP-Word 类）识别优化：①结构化 OCR——jianpuOcr.ts 按拓扑特征（孔洞数/孔高、上中下横带、左右墨量比）分类数字 1-7/0，自动填锚点标签，4 字体 70 样本 94% 准确 0 误判（无法判定返回空由用户补）；②细带处理——<8px 行带区分下划线带（拒收+用于谱行判定 underlineBelow）与高音点小点带（照常切分），修复印刷谱「数字与下划线间有细缝导致谱行被判歌词行」问题，likelyNote 改用宽高比中位数；③小点归并改就近方向（去掉屏障），碎块 token≥1 即可归并；④防堆叠——接受时按位置阈值跳过已存在锚点，新增「清理重复」「清空本页」按钮与 store.removeDuplicateAnchors/clearPageAnchors | `src/domain/jianpuOcr.ts`（新增）`src/domain/jianpuDetect.ts`（emitBand 重构）`src/stores/jianpu.ts` `src/views/JianpuView.vue` | `DetectToken.label?: string`；`Features` 增加 holeHeight/botLeft；store 新增 clearPageAnchors/removeDuplicateAnchors/pageAnchorsCount；acceptSelectedLines 增加位置去重与 OCR 标签填充 | OCR 是辅助初值不保证全对（3 最难判常为空）；行带 min 高度 8→3 会产生少量碎 text 行（默认不勾选，无害）；锚点 y 阈值去重 0.012/0.022 归一化坐标 |
| IB-20261229-005 | 2026-12-29 | tonyao-only | done | 识别能力扩展（用户要求）：①多栏谱面支持——垂直投影找「宽度≥3%页宽的连续空白带」分栏（音符间列间隙宽度小不会误分），逐栏独立分行分析，行号按左栏→右栏递增；②识别分辨率上限 1400→2200px（小字号谱面受益）；③读序规则改为「页→识别行号→x」，多栏锚点序列不再左右栏交错，手动锚点（line=-1）退回 y,x | `src/domain/jianpuDetect.ts`（splitColumns/analyzeRegion 重构）`src/domain/jianpu.ts`（cmpReading 行号优先）`src/stores/jianpu.ts`（分辨率） | `cmpReading` 签名增加 `line` 参与比较（行为变更：识别行号不同的锚点先比行号再比 y）；行 index 跨栏全局递增 | 双栏合成页验证：2 栏×2 行各 37 数字+2 延时线全对；单栏回归无退化。含居中标题的跨栏墨迹可容忍（阈值 3% 页高）；若出现误分栏/漏分栏请反馈样本 |
| IB-20261229-004 | 2026-12-29 | tonyao-only | done | 识别算法按用户思路重构：行内符号四分类（digit/dot/bar/dash，按行内宽高中位数启发式）；锚点只生成在数字符号正下方（贴符号自身底部，含并入的低音点，不再用整行最低点）；新增小点行归并后处理（八度点/附点因行间空隙独立成带时，按全局字形中位宽判定并并回相邻行最近符号），避免小点被误判为数字 | `src/domain/jianpuDetect.ts`（TokenKind、DetectToken.kind、小点行归并）`src/stores/jianpu.ts`（accept 过滤 digit） | `DetectToken.kind: 'digit'\|'dot'\|'bar'\|'dash'`；锚点 y 改为 token 自身底部+0.01 | 行分类 kind/likelyNote 在小点归并后会重估；延时线「-」与小节线不再生成锚点，后续若需为休止/延时打点需另行登记 |
| IB-20261229-003 | 2026-12-29 | tonyao-only | done | 实测反馈迭代：①锚点标签改实心彩色胶囊（自动=蓝/手动=琥珀，与谱面黑色数字明显区分），新增「隐藏锚点」开关便于对照谱面；②调号/拍号/速度块（如「1=A 4/4 ♩=88」）识别为独立内容行，接受时整块生成一条独立内容条目（不生成逐音锚点），右侧面板可编辑类型/文本/删除 | `src/domain/jianpuDetect.ts`（行 kind 分类）`src/domain/jianpu.ts`（JianpuMeta 模型）`src/stores/jianpu.ts` `src/views/JianpuView.vue` `src/components/jianpu/JianpuCanvas.vue` `AnchorList.vue` | `DetectResultLine.kind: 'note'\|'meta'\|'text'`；`JianpuDoc.metas: JianpuMeta[]`（旧持久化数据自动补空数组）；store 新增 `showAnchors`/`selectedMetaId`/`selectMeta`/`updateMeta`/`deleteMeta`/`metaCount` | metas 不参与锚点序列；后续基于锚点的功能请以 `doc.anchors` 为唯一音符序列，独立内容单独管理 |
| IB-20261229-002 | 2026-12-29 | tonyao-only | done | 简谱识别与锚点工作台：导入图片→版面分析识别音符→数字下方生成锚点；锚点可编辑/拖拽/手动补插，插入按读序或指定位置重排（后续功能基于锚点序列）；真实照片 E2E 16/16 通过（两页识别 59 行/611 锚点/插入重排/批量赋值/持久化） | `src/domain/jianpu.ts` `jianpuDetect.ts` `jianpuDetectClient.ts` `src/workers/jianpuDetect.worker.ts` `src/stores/jianpu.ts` `src/views/JianpuView.vue` `src/components/jianpu/*` `router` `TopBar` | `/jianpu` 路由；`useJianpuStore`（doc/pages/anchors 读序数组=规范序列）；锚点序号=数组位次，插入/删除自动重排 | 识别为启发式版面分析（连通域+行聚类），不承诺 100%；手动兜底 + 行文本批量赋值 | 
| IB-20261229-001 | 2026-12-29 | tonyao-only | done | 项目骨架：Vue 3 + Vite + TS + vue-router + pinia 空壳（可构建运行）；Tauri 桌面壳待 Rust 工具链就绪后补 | `package.json` `vite.config.ts` `tsconfig*` `index.html` `src/`（main/App/router/views/stores/domain/styles/components）`.gitignore` `README.md`；总线三/四节填充实际契约 | 新增 `APP_VERSION=0.1.0`（`src/domain/types.ts`）；路由 `/` 与 404；`stores/ui.ts` 面板开合 | 桌面壳、构建产物、依赖说明见 CONTRIBUTING 2.1 |
| IB-20261228-001 | 2026-12-28 | tonyao-only | done | 新建新人加入与开发指南 CONTRIBUTING.md | `CONTRIBUTING.md` | 无代码接口 | 新成员按指南操作；技术栈依赖确定后补充其 2.1 节 |

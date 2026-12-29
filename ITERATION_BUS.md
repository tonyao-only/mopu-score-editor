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
| IB-20261229-029 | 2026-12-29 | workbuddy | done | 架构解耦收尾（接手上一会话 429 中断的半成品并完成三块）：①编辑开关下沉到分组头——面板头开关移除，每个分组头（.g-head）自带「编辑」checkbox，绑定分组级状态 store.editGroups（key=domainId 或 raw-{page}:{line}，localStorage score-editor:al-edit-groups 记忆），开启后仅该组点击单元进入行内改值；方向键分流改按选中锚点所在分组判定（getter groupEditActive）；垂直级联禁止跨页——selectAnchorStep 垂直方向目标组不在当前页即停止（不翻页），水平序列切换保持跨页翻页。②识别规则与算法解耦——新增 src/domain/recognition/（types.ts 定义 RecognizeRules 接口：classifyToken/isLikelyNote/classifyLine/labelToken；digitRules.ts 数字识别规则集，阈值原样迁移）；jianpuDetect.ts 符号分类/谱行判定/行分类/结构 OCR 全部委托规则集，共享类型下沉 recognition 并原地再导出保持兼容，算法收尾修正（移除残留 ocrDigitAt 导入、补 DetectToken 类型导入）。③锚点编辑封装——新增 src/features/anchorEditor/（geometry.ts 几何常量与域框计算/domainsOverlap/syncDomainY/domainHorizontalBounds；placement.ts placeAnchorInDomain 落位规则；domainRules.ts clampRectToGaps 避让 + mergeOverlappingDomainsDoc 级联合并，MergeOutcome 含 redirect 选中重定向映射）；store 收尾接线：updateAnchor 域内水平钳制改用 domainHorizontalBounds、mergeOverlappingDomains 委托 mergeOverlappingDomainsDoc（选中态经 redirect 重定向）。验证：npm run build（vue-tsc+vite）通过；CDP 冒烟 6 项全过（面板头开关已移除+分组头开关就位/关闭态点击仅选中/组编辑开启行内改值 Enter 落库+分组持久化/编辑组 ↓ 级联到相邻域同列+关闭后 ↓ 恢复微调/注入重叠域合并成员并入+选中重定向/垂直级联页末不翻页且 ↑ 级联回同列） | src/domain/recognition/（新增 types/digitRules/index）src/domain/jianpuDetect.ts src/features/anchorEditor/（新增 geometry/placement/domainRules/index）src/stores/jianpu.ts src/components/jianpu/AnchorList.vue src/views/JianpuView.vue | 接口变更：store.gridEdit/setGridEdit 移除，改为 editGroups/toggleGroupEdit/isGroupEditing/groupKeyOf/getter groupEditActive（分组级，默认全关）；jianpuDetect 共享类型改由 domain/recognition 导出（原地 re-export 兼容旧 import 路径）；features/anchorEditor 为锚点编辑唯一规则出口，后续编辑能力优先落此模块，store 只做状态绑定与消息拼装 | 无 |
| IB-20261229-028 | 2026-12-29 | workbuddy | done | 用户五项要求（配截图=格内操作按钮行）：①点击双向级联跳转——画布↔网格互跳定位本已有（双向 watch scrollIntoView），补齐面板内级联：域管理行点击后滚动到对应锚点分组（al-group-{id}），分组标题可点（.g-title.jump）级联跳转到上方行域管理对应行（al-domain-{id}）并选中；②网格编辑功能——单元识别值从只读改为行内编辑；③基准锚点设置改右键选项框、左键只做选中——移除格内 ↑↓⤵⌖✕ 按钮排，cell 右键（contextmenu.prevent）弹 Teleport 菜单：设为基准锚点（仅域成员且非基准时显示，已是基准显示占位说明）/在此之后插入/序列前移/序列后移/删除锚点，点击/滚动/Esc/resize 关闭；④网格头区域增加编辑开关——al-head 右侧「编辑」checkbox（store.gridEdit，localStorage 记忆 score-editor:al-edit），开启后点击单元=选中+行内输入框直接改识别值（Enter 提交/Blur 提交/Esc 取消），关闭后点击仅选中；⑤方向键切换选中——gridEdit 开启时 ArrowLeft/Right=序列前/后一位、ArrowUp/Down=跨行域级联（优先相邻域同列 colIndexOf 匹配，无同列取边缘锚点；未入域按组内相对位置；跨页自动翻页，store.selectAnchorStep），关闭时保持原 nudge 微调（JianpuView onKey 分流）。验证：npm run build（vue-tsc+vite）通过；CDP 冒烟 10 项全过（左键选中无按钮排/右键菜单/设基准生效/行内输入框/Enter 改值/→后移/↓级联/↑级联/关闭开关恢复微调/分组级联跳域） | src/stores/jianpu.ts（gridEdit/setGridEdit/selectAnchorStep）src/components/jianpu/AnchorList.vue（编辑开关/行内编辑/右键菜单/级联定位/样式）src/views/JianpuView.vue（方向键分流） | 行为变更：格内操作按钮移除（右键替代）；编辑开关默认关闭（记忆上次状态） | 无 |
| IB-20261229-027 | 2026-12-29 | workbuddy | done | 用户要求：行域存在重复情况，行域不可叠加。实现四层：①绘制防叠——addDomainRect 与同页既有域相交（开区间语义，边界相触不算重叠）即拒绝创建并提示行域号；②拖拽/拉伸防叠——updateDomainRect 应用 patch 后与同页其他域相交则回退旧矩形（在锚点重映射前检查，回退零副作用）；③重识别域框重算防叠——recognizeDomain 重算框与同页其他域竖向相交且水平重叠时，按重叠深度浅的一侧水平避让（左推=左缘推到对方右缘右缘保持/右缩=右缘缩到对方左缘），避让后宽<DOMAIN_MIN_SIZE 则保留原框，提示「域框已避让相邻行域/保持原状」；④存量清理——新增 mergeOverlappingDomains（级联合并直到无重叠：保留锚点较多一方，成员并入、保留域取两域并集、无基准继承对方基准、成员 y 对齐基准），EditCards 域工具行新增「☰ 合并重叠域」按钮。验证：npm run build 通过；CDP 冒烟 7 项全过（相交拒绝/边界相触允许/拖动回退/合法拖动生效/拉伸回退/合并成员并入+y 对齐/无重叠提示） | src/stores/jianpu.ts（domainsOverlap、addDomainRect/updateDomainRect/recognizeDomain 防叠、mergeOverlappingDomains）src/components/jianpu/EditCards.vue（合并按钮） | 行为变更：拖拽域框到相邻域上会被弹回原位；重识别域框自动避让邻居 | 无 |
| IB-20261229-026 | 2026-12-29 | workbuddy | done | 用户要求：点击行域已知时新增锚点直接划归该行域，且受基准锚点与行域规则约束，落位按前后锚点动态计算并注意左右区间闭合。实现（addAnchorAt 增强）：①域归属/基准 y 锁定沿用现有命中逻辑；②x 动态落位——先钳到域水平边界（图标半宽归一化边距，与 updateAnchor 同口径），再按域内成员排序取左邻（闭 [prev.x,·]）与右邻（开 (·,next.x]）：落在闭区间端点（与邻点 x 重合或距离<EPS=0.0015）时收敛到前后中点；仅末位重合 ε 右移、仅首位重合 ε 左移；最终强制开区间 (prev.x,next.x)∩域边界，极端贴近取中点兜底；③插入位缺省时按左邻续排（insertAnchorAfter(prev)），序列与 x 严格同序、列位无歧义；提示语附「落位已按前后锚点动态修正」。验证：npm run build 通过；CDP 冒烟 6 项全过（归域+y 锁基准+开区间落位/闭端中点/左侧最左读序第一/末端 ε 右移续排/边距钳制/乱序连点 5 次后 D1 成员 x 严格递增 0.45,0.5,0.52,0.55,0.58,0.6,0.7） | src/stores/jianpu.ts（addAnchorAt 落位动态计算） | 行为变更：域内点击落锚位置可能被动态修正（不再原样记录点击 x）；x 与邻点重合的点击自动吸附中点 | 无 |
| IB-20261229-025 | 2026-12-29 | workbuddy | done | 用户三项手势/交互优化：①新建域手势适配——「＋行域」改为拖拽绘制矩形（预览虚线框 .jp-draw，松手 >6px 才创建，纯点击不再产生退化小框；纯点击命中已有行域=选中并切回选择工具，空白=提示拖拽），store.addDomainAt（点击中心建默认框）替换为 addDomainRect(page,x,y,w,h)；②重新识别锚点打字机动画——store 新增 recallBatch（recognizeDomain 新建锚点 id 序列），画布 twIndex 按数量调速（interval=clamp(1000/n,30,150)ms，总时长约 1s），锚点加 tw 类（tw-in 0.22s ease-out both + 内联 animation-delay 依次显现）；③锚点模式优化——行域隐藏但仍监听：选择/删除工具下点击行域区域 → 短暂显示域框 1.4s（flashDomainId）+ 提示「此区域是行域 N」（快速归组感知），addAnchorAt 命中域归组本就生效；增删机制改粘滞——addAnchorAt 不再落锚后回退选择工具（可连续点击落锚），del 工具本就连续，提示文案同步更新（EditCards hint）。验证：npm run build 通过；CDP 冒烟测试 5 项全过（拖拽建域/纯点击空白不建域/点击域选中+工具切换/锚点模式域感知提示/recallBatch 存在） | src/stores/jianpu.ts（recallBatch/addDomainRect/粘滞落锚）src/components/jianpu/JianpuCanvas.vue（拖拽绘制+点击语义/tw 动画/flashDomain）src/components/jianpu/EditCards.vue（提示文案） | 行为变更：「＋行域」「＋锚点」均为粘滞工具，Esc 或点其他工具退出；纯点击画布不再产生默认大小域框 | 无 |
| IB-20261229-024 | 2026-12-29 | workbuddy | done | 用户实测两项：①域底边与锚点底边过远；②重新识别后没有清除重复项（截图：数字行下方出现上下两排锚点，域框下边远超锚点）。根因：recognizeDomain 对窗口内每个含数字的候选行都生成锚点（flatMap 全部候选行）——窗口竖向罩住数字行+歌词/文本行时每行各建一排锚点（重复排），且 digits 并集的 y 延伸进下方行把 domainRectFrom 的外接范围拉低（域底边远离锚点）；同时清除范围只含本域成员，窗口内其他域/游离的残留锚点未被清除。修复：①锚点只从「最佳行」（窗口内数字最多、note 优先）生成，digits 不再逐行并集，域框=最佳行 bbox ∪ 新锚点图标范围，底边贴齐；②清除范围扩展为「本域全部锚点 ∪ 识别窗口内其他锚点」（x 在窗口水平范围 ±0.005、y 在窗口顶到窗口底+下延带 hangBand=2×图标半高+0.02，覆盖挂在数字下方略低于窗口底缘的锚点），提示语新增「清除重复项 N」。验证：npm run build 通过；服务端模块已含新逻辑（curl 确认），HMR 生效待实测 | src/stores/jianpu.ts（recognizeDomain 单行建锚 + 窗口清除） | 行为变更：窗口罩多行时只保留数字最多行的锚点；其他域若与本窗口重叠，其窗口内锚点会被清除（重叠域本就是重复项） | 无 |
| IB-20261229-023 | 2026-12-29 | workbuddy | done | 用户指示：域内重新识别前先清除所有锚点，消除原始数据影响。实现：recognizeDomain 在识别落位前删除本域全部既有锚点并置空 baseAnchorId，域框重算的并集只含新识别锚点（不再并入旧成员）；建锚仅做页级去重防与其他域重叠；基准由 reassignBases 以最左成员补位并同步域内 y；识别结果为空时提示已清除原锚点数（此时域框保持不变）。上一版「重对位」方案（IB-022）被本方案替代。验证：npm run build（vue-tsc+vite）通过；HMR 生效待实测 | src/stores/jianpu.ts（recognizeDomain 清空重建） | 行为变更：重新识别会删除本域手动锚点（用户明确要求清除所有锚点）；其他域锚点不受影响 | 无 |
| IB-20261229-022 | 2026-12-29 | workbuddy | done | 用户实测：域内重新识别后锚点跑到数字上方。根因链：重新识别时旧锚点 y 被去重保留（陈旧值：拖动过/旧语义残留/此前对位偏差），随后 alignDomainY/reassignBases 又把全成员 y 对齐到基准锚点——基准 y 陈旧时整行锚点被拽离数字（截图：图标齐刷刷悬在数字上方、域顶边随之被成员并集撑上去）。修复（重对位语义）：重新识别一律以最新识别结果为准——本域成员按 x 邻近（<0.012）匹配新识别位，x/y 直接回写到数字底缘下方位置并回填空标签（snapped 计数）；x 邻近但 y 陈旧的成员因此不再产生重复新建；非成员仍按页级 x+y 去重跳过；基准锚点未拿到新识别位（如手动锚点不在结果里）时基准改判给最左已对位成员，避免陈旧基准再次把整行拽偏；无识别结果时不动任何锚点。提示语新增「重对位 N」。验证：npm run build（vue-tsc+vite）通过；HMR 生效待用户重识别实测 | src/stores/jianpu.ts（recognizeDomain 去重块重写为重对位） | 行为变更：重复识别会把成员锚点吸附到最新识别位（手动锚点若无 x 邻近数字则保持原位） | 无 |
| IB-20261229-021 | 2026-12-29 | workbuddy | done | 用户三项反馈：①域重新识别后域空间未按「算法识别+锚点大小」计算——recognizeDomain 域框重算的锚点集合只含本次识别候选，本域既有成员锚点（上轮识别/手动添加）落在重算后域框之外，修复：pts 扩为「识别候选 ∪ 本域既有成员」；②域底边应贴锚点底边（微小间隙、视觉不重叠）——ANCHOR_ICON_HALF_PX 由 10px 收紧到 8px（=16px 图标实际半高），domainRectFrom 的 y1=锚点中心+图标半高即图标底缘，域底边与图标底缘齐平不再多出 2px；③域模式受支配锚点标示改域同色——gov 类由青绿 #0d9488 改为域选中边框同色玫瑰红 #e11d48（圆环/镜片填充/气泡同步）。验证：npm run build（vue-tsc+vite）通过；待用户实测 | src/stores/jianpu.ts（ANCHOR_ICON_HALF_PX=8、recognizeDomain pts 并集）src/components/jianpu/JianpuCanvas.vue（gov 配色） | 行为变更：域框左右余量同步略收紧（图标半宽 8px）；手动/选中锚点颜色优先级不变（CSS 后序类覆盖 gov） | 无 |
| IB-20261229-020 | 2026-12-29 | workbuddy | done | 用户四项反馈：①所有识别默认去重——recognizeDomain 去重从「仅本域成员」升级为页级（同页任一既有锚点过近即不重建，防跨域重复；仅本域成员回填 OCR 标签；accept 建域本就页级）；②锚点图标超出域左右边框——新增统一域几何 domainRectFrom（域=算法识别 bbox ∪ 全部锚点图标外接范围，图标半宽/半高按 10px/stageW·H 归一化换算），recognizeDomain 域框重算、accept 建域、域对齐锚点三处统一；updateAnchor/updateDomainRect 的域内 x 边距由固定 0.006 改为图标半宽归一化，nudgeAnchor x 微调改走 updateAnchor 统一钳制；③锚点模式下基准锚点 y 改变时域下边框跟随——updateAnchor 基准分支在 syncDomainY 后按 baseY+图标半高重算 dom.h（域底=基准锚点图标底缘）；④域的实际空间由锚点加算法识别区域决定——即②的统一域几何口径，accept/recognize/fit 全部收敛到 domainRectFrom。验证：npm run build（vue-tsc+vite）通过；待用户实测 | src/stores/jianpu.ts（domainRectFrom/iconHalfNorm、三处建域口径、updateAnchor 边距与基准跟随、nudgeAnchor 统一钳制） | 行为变更：域框可能比识别 bbox 宽（左右含图标余量）；拖基准锚点上下会实时改变域高 | 无 |
| IB-20261229-019 | 2026-12-29 | workbuddy | done | 用户实测反馈三项：①域模式下受域支配的锚点应标示——画布新增 governedIds（域模式∩可见域成员），锚点加 gov 类（青绿 #0d9488 圆环+镜片填充+气泡），随选中域联动；②域拉伸后裁剪区域重跑识别但不缩放裁剪照片——确认现状已满足：裁剪块按整页识别同一比例（2200 上限）1:1 取像素回填整页画布，无单独缩放，无需改动；③域内识别后域高没包含识别的锚点——根因：域下延带是固定常量 DOMAIN_ANCHOR_BAND=0.024（归一化页面高度），锚点图标是固定 16px 像素，宽条谱截图/低缩放下 stageH 小，图标归一化占比（8px/stageH≈0.027+）超过带宽，图标戳出域框。修复：新增 iconHalfNorm(pageH,zoom)=10px/stageH 与 anchorBand=max(0.024, ANCHOR_Y_OFFSET+iconHalfNorm)，recognizeDomain 域框重算、accept 建域、域对齐锚点三处统一改用动态带宽。验证：npm run build 通过；待用户实测 | src/stores/jianpu.ts（iconHalfNorm/anchorBand + 三处域高）src/components/jianpu/JianpuCanvas.vue（governedIds + gov 类 + 样式） | 行为变更：域高随当前缩放动态计算（缩放明显变化后旧域框不自动重算，重新识别/域对齐即按当前缩放刷新） | 无 |
| IB-20261229-018 | 2026-12-29 | workbuddy | done | 用户实测反馈：框选域内重跑算法识别是有意设计（扩充识别区域），但识别效果远差于整页直接识别。根因：检测算法全部按「当前图尺寸」取相对阈值——Otsu、分栏间隙（gutterThr=max(2,h*3%)、minGutter=max(20,w*3%)、minRegion=w*12%）、逐带宽高中位数、8px 细带——裁剪图远小于整页时这些阈值语境全面退化：音符间隙被误判成栏、小 token 集上中位数失稳致小点/延时线误判成数字、窗口数字<6 时整页谱行启发式 digitCount≥6 判不成 note。修复（回填整页画布法）：裁剪块按整页识别同一比例（2200px 上限）取像素，回填到整页尺寸背景画布（背景色=裁剪块边界环中位灰，白底/深底通用）原相对位置，对整张画布跑 runDetect——阈值行为与整页识别完全一致，token 坐标即页面归一化坐标；候选=窗口内含数字的行（排除 meta 块，不强依赖 note 类型），域框仍按数字最多谱行（note 优先）bbox+锚点带重算；去重回填逻辑不变。验证：合成谱行 Node 自检（esbuild bundle）——整页 10 数字基准、窗口罩 5 个数字，回填法窗口 token 与整页基准逐一对齐（<2px）ALL OK；npm run build（vue-tsc+vite）通过；待用户导入真实谱图实测 | src/stores/jianpu.ts（recognizeDomain 重写为回填整页画布） | 行为不变接口不变：域内识别仍是裁剪重跑，但结果应与整页直接识别同质；框选比整页行更宽时还能找回整页被截断的符号 | 无 |
| IB-20261229-017 | 2026-12-29 | trae | done | 用户反馈：域内重识别语义明确——拉伸域框只是「扩充识别区域」（避免下划线/小点/相邻内容被截断），♻ 识别完成后域框按算法规则重算：recognizeDomain 在 token 页坐标映射后，取数字最多的主谱行（歌词等辅助行无数字符号不参选，防拉伸罩入多行时误选），域 = 该行符号外接框 + DOMAIN_ANCHOR_BAND 下延带（与 accept 建域规则一致）；识别落空时域框保持不变并提示。验证：npm run build 通过；实际观感待用户确认 | `src/stores/jianpu.ts`（recognizeDomain 主谱行选取+域框重算+消息）`src/components/jianpu/EditCards.vue`（♻ 按钮提示文案） | 行为变更：recognizeDomain 完成后域框=算法 bbox+锚点带（用户拉伸的框仅作裁剪窗，不保留） | 无 |
| IB-20261229-016 | 2026-12-29 | trae | done | bug 修复（用户反馈）：域模式下行域无法点选——锚点 SVG 图标仍拦截点击，onAnchorDown 门禁 return 未 stopPropagation，冒泡到舞台走「取消选中」分支。修复：①.jp-anchor pointer-events 仅锚点模式开启（域/浏览模式穿透到舞台）；②域模式选择工具点舞台恢复「点行选域」——命中行域即选中、空白处取消 | `src/components/jianpu/JianpuCanvas.vue`（pointer-events 分模式 + onStageDown 域选择分支） | 无接口变化；锚点在域/浏览模式完全不可命中 | 无 |
| IB-20261229-015 | 2026-12-29 | trae | done | 用户反馈三项：①选中行域取消阴影/实线/光晕，改为虚线框变色（玫瑰红虚线+淡红填充）标识选中，归属提示也改回虚线加亮；②细边拉绳易失效——废除四边拉伸把手，改为四角顶点弧形示意把手（CSS 四分之一圆角 13px 外贴角点，拖角=同时调两邻边，normRect 保证最小尺寸 0.02 时固定对角+页界裁剪）；③锚点/行域编辑统一收纳为互斥工作模式 mode: none|anchor|domain（+anchorTool select/add/del、domainTool select/add），setMode 切换即清空两类选中与子工具，画布/面板全线门禁（onAnchorDown 仅锚点模式、onDomainDown/onCornerDown 仅域模式选择工具、addAnchorAt/addDomainAt store 层二次门禁），右侧面板点选自动切入对应模式；落锚/建域完成后子工具回 select（保持模式）。验证：npm run build 通过，模式条浏览器冒烟 4/4（初始/锚点激活/互斥切换/双关闭）；角把手拉伸与选中变色观感待导入图片后确认 | `src/stores/jianpu.ts`（mode 状态机替换 editMode、setMode/setAnchorTool/setDomainTool、addAnchorAt/addDomainAt 门禁）`src/components/jianpu/EditCards.vue`（模式条+子工具重写）`src/components/jianpu/JianpuCanvas.vue`（角把手+选中样式+模式门禁）`src/components/jianpu/AnchorList.vue`（点选切模式） | 行为变更：editMode 移除（store.debug 钩子消费者注意）；setPendingAfter 自动进锚点模式＋落锚工具 | 键盘 Delete 仍作用于选中锚点（锚点模式语义）；域模式点空白取消选中域 |
| IB-20261229-014 | 2026-12-29 | trae | done | 用户截图反馈两项：①行域=识别虚线框原样——accept 建域取行符号 bbox 不做外扩（DOMAIN_PAD_* 废除，w/h 仅做页界与最小尺寸兜底）；②行域向下补锚点占用带（DOMAIN_ANCHOR_BAND=0.024）、锚点 y 从「数字垂直中心」改为「数字底缘+ANCHOR_Y_OFFSET(0.01)」挂到数字下方，图标圆环不再覆盖识别字符；recognizeDomain 同步新 y 语义（t.y1 底缘+offset）；migrate/fit 反推域框改为「向上覆盖数字字形 DOMAIN_DIGIT_BAND=0.03 + 向下容锚点带」；悬停/选中气泡移到锚点下方避让数字。npm run build 通过；实际观感待用户在 5174 确认 | `src/stores/jianpu.ts`（几何常量与 accept/recognize/migrate/fit）`src/components/jianpu/JianpuCanvas.vue`（气泡位置） | 行为变更：锚点 y 语义=数字底缘下方 0.01（旧数据锚点仍在数字中心，混用页建议「清空本页」后重新识别）；行域=识别 bbox+下延带 | 新旧锚点 y 阈值差约 0.02（≈去重阈值 0.022 边界），旧页重识别前先「清空本页」避免重复锚点 |
| IB-20261229-013 | 2026-12-29 | trae | done | 用户反馈两项：①行域框改为「识别符号外接框+锚点占用边距」——accept 建域/旧数据迁移/域对齐锚点统一按 bbox 外扩（DOMAIN_PAD_X=0.01；基于识别框 y±0.012、基于锚点点位 y±0.02），观感与画布识别虚线框一致且容得下锚点图标；②行域操作卡顿根因=拖拽经 Vue 响应式 ref（dragRect/dragAnchorPos）每帧全量重渲染（数百锚点 vnode 重建）——改为拖拽期间零响应式：applyMove 直接写 DOM（域框 left/top/width/height、move 模式成员锚点按 data-anchor-id 查询后 transform 平移预览、锚点拖拽 left/top），pointerup 一次性提交 store 并把内联样式对齐最终值（响应式绑定随后接管，无闪跳）。验证：npm run build 通过；拖拽流畅度与行域框观感需导入图片后人工确认 | `src/components/jianpu/JianpuCanvas.vue`（拖拽直写 DOM 重构：DomainDrag/AnchorDrag 持 el 引用，移除 dragRect/dragAnchorPos/domainDragId 响应式状态）`src/stores/jianpu.ts`（建域/迁移/对齐的 bbox+边距常量） | 无对外接口变化；updateDomainRect 提交语义不变 | resize 拉伸时成员锚点不做实时预览（非等比映射复杂），松手提交时重映射落位；move 拖拽中成员锚点为整体平移预览，松手后按等比精确落位 |
| IB-20261229-012 | 2026-12-29 | trae | done | 域编辑体验专项（用户 4 点反馈）：①锚点/域编辑梳理为两张选项卡片 EditCards（锚点卡：＋锚点/－锚点+模式提示行；行域卡：＋行域+选中域操作 ♻重新识别/⌂域对齐锚点/↕对齐y/✕删除行域，未选域时禁用），工具栏三个模式按钮移入卡片；②域编辑不再全部显示行域（堆叠）——画布只渲染「选中域∪选中锚点所属域」，none 模式点谱行/空白即选中/取消所属域（onStageDown 行域命中）；③域内锚点跟随域位置——updateDomainRect 把成员锚点按旧矩形相对位置重映射到新矩形（x 等比+0.6% 边距约束、y 随基准 syncDomainY/无基准等比），新增 fitDomainToAnchors 按锚点外接范围收纳既有分离域框；④域内识别 recognizeDomain——按域框像素裁剪页面跑 runDetect，token 坐标映射回页面：距既有锚点 <0.012/0.022 的不重建（标签为空则回填 OCR 值），新位置生成锚点按读序入域并补基准。验证：store 逻辑 Node 自检 10/10（平移跟随/等比重映射/域对齐锚点/空域提示/删除回归），npm run build 通过，卡片 UI 浏览器冒烟 4/4；②③④画布交互与 ④ 的裁剪识别需导入图片后人工确认 | `src/stores/jianpu.ts`（updateDomainRect 锚点跟随、fitDomainToAnchors、recognizeDomain）`src/components/jianpu/JianpuCanvas.vue`（域可见性收敛、点行选域）`src/components/jianpu/EditCards.vue`（新增）`src/views/JianpuView.vue`（工具栏瘦身+卡片挂载）`src/components/jianpu/AnchorList.vue`（行域行加 ♻ 识别入口） | store 新增 `fitDomainToAnchors/recognizeDomain`；updateDomainRect 行为变更（成员锚点随域重映射，pointerup 一次性提交）；画布域覆盖层可见性=选中域∪选中锚点所属域；行域卡操作以 selectedDomainId 联动 | 域框裁剪识别仅覆盖域内墨迹（下划线带在域外时减时线仍不入锚点，与整页识别一致）；防堆叠阈值沿用 0.012/0.022；recognizeDomain 未在无头环境验证（依赖 canvas），若有偏差反馈域框截图 |
| IB-20261229-011 | 2026-12-29 | trae | done | 锚点序列→简谱草稿生成（管线闭环第一步）：①新增 `src/domain/jianpuGen.ts` 纯函数——parseNoteLabel 标签解析（[b#]数字+高/低八度点/附点/减时线，全角归一化，多数字连写与非法记号报 issue）、generateDraft 草稿生成（行域按数组序成行+域内 x 排序，未入域锚点按页/识别行归组附后，metas 提取为头部）、draftToText 输出 DSL 风格文本（? = 待补标签，头部 title/key/time/tempo）；②新增 DraftPanel 面板（只读 textarea+复制按钮+统计：总数/待补/异常/休止），工作台工具栏加「简谱草稿」开关；③自检：tsc 编译 + node 断言 33/33 通过（解析/规范化/排序/统计/文本），空态浏览器冒烟 3/3 通过，npm run build 通过 | `src/domain/jianpuGen.ts`（新增）`src/components/jianpu/DraftPanel.vue`（新增）`src/views/JianpuView.vue`（工具栏按钮+面板挂载） | `parseNoteLabel/noteToken/generateDraft/draftToText`（domain 层新增导出）；无 store/类型改动（JianpuDoc 不变） | 草稿仅为音高序列+标签修饰，不含小节线/时值推断（bar/dash token 与下划线带信息未持久化，属后续迭代：accept 时保留时值线索→草稿带小节/减时线）；标签记法与 12_乐谱编辑器 DSL 兼容（子集） |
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

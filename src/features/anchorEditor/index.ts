/**
 * 锚点编辑模块（features/anchorEditor）——IB-20261229-029。
 *
 * 职责边界：锚点模式 + 域模式的**全部编辑规则与几何计算**，
 * 封装为与 UI 无关的纯 TS 模块。分层：
 *
 *   UI 组件（JianpuCanvas/EditCards/AnchorList —— 渲染与手势）
 *     └─ store 门面（stores/jianpu.ts —— 状态、持久化、提示语）
 *          └─ 本模块（编辑规则：几何/落位/域规则，纯函数无 UI）
 *               └─ domain 层（jianpu 数据模型 + jianpuDetect 识别算法
 *                  + recognition 识别规则层）
 *
 * 识别规则与算法解耦见 src/domain/recognition（RecognizeRules 接口，
 * 当前数字识别 digitRules，后续特殊符号/文字识别按接口扩展）。
 * 后续新增编辑能力（如音符语义编辑、跨页组操作）优先落在本模块，
 * store 只做状态绑定与消息拼装，UI 不直接实现规则。
 */
export * from './geometry';
export * from './placement';
export * from './domainRules';

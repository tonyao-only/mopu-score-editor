/**
 * 识别规则层门面（IB-20261229-029）：
 * 算法管线（jianpuDetect）通过 RecognizeRules 接口消费本目录规则集；
 * 当前默认 digitRules（数字识别），后续特殊符号/文字识别按接口扩展注册。
 */
export * from './types';
export { digitRules } from './digitRules';

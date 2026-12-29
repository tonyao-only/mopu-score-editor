/**
 * 锚点编辑模块 · 落位规则（IB-20261229-029）。
 *
 * 域内手动落锚的位置规则（原 store 内联逻辑抽出为纯函数）：
 *   1. 域水平边界约束（图标半宽归一化边距）；
 *   2. 前后锚点区间约束——左邻闭 [prev.x, ·]、右邻开 (·, next.x]，
 *      与邻点 x 重合（闭区间端点）时收敛到前后中点；
 *      仅末位重合 ε 右移、仅首位重合 ε 左移；
 *   3. 最终收敛：开区间 (prev.x, next.x) ∩ 域边界，极端贴近取中点兜底，
 *      保证锚点序列与 x 严格同序、列位无歧义。
 */

import type { JianpuAnchor, JianpuRowDomain } from '@/domain/jianpu';
import { domainHorizontalBounds } from './geometry';

/** 端点重合判定步长（归一化页面宽度） */
const EPS = 0.0015;

export interface AnchorPlacementInput {
  /** 点击位置（归一化，已 clamp01） */
  clickX: number;
  /** 落锚 y（基准锚点 y；无基准时即点击 y，由调用方决定） */
  y: number;
  dom: JianpuRowDomain;
  /** 本域全部成员锚点（含基准） */
  members: JianpuAnchor[];
  pageW: number | undefined;
  zoom: number;
}

export interface AnchorPlacementResult {
  x: number;
  y: number;
  /** 落位相对点击位置被动态修正 */
  adjusted: boolean;
  /** 左邻成员 id（存在时按其后续排，序列与 x 严格同序） */
  prevId: string | null;
}

export function placeAnchorInDomain(input: AnchorPlacementInput): AnchorPlacementResult {
  const { dom, members: allMembers, pageW, zoom } = input;
  const { lo, hi } = domainHorizontalBounds(dom, pageW, zoom);
  let px = Math.min(Math.max(input.clickX, lo), hi);
  const sorted = allMembers.slice().sort((p, q) => p.x - q.x);
  const prev = [...sorted].reverse().find((a) => a.x <= px) ?? null; // 左邻（闭）
  const next = sorted.find((a) => a.x > px) ?? null; // 右邻（开）
  let adjusted = false;
  if (prev && next) {
    if (px - prev.x < EPS || next.x - px < EPS) {
      px = (prev.x + next.x) / 2; // 端点重合：取前后中点
      adjusted = true;
    }
  } else if (prev && !next) {
    if (px - prev.x < EPS) {
      px = prev.x + EPS; // 末位闭端：ε 右移
      adjusted = true;
    }
  } else if (!prev && next) {
    if (next.x - px < EPS) {
      px = next.x - EPS; // 首位左端：ε 左移
      adjusted = true;
    }
  }
  // 最终收敛：开区间 (prev.x, next.x) ∩ 域边界；极端贴近时取中点兜底
  if (prev) px = Math.max(px, prev.x + EPS);
  if (next) px = Math.min(px, next.x - EPS);
  if (prev && next && px >= next.x) px = (prev.x + next.x) / 2;
  px = Math.min(Math.max(px, lo), hi);
  return { x: px, y: input.y, adjusted, prevId: prev?.id ?? null };
}

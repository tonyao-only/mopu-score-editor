/**
 * 锚点编辑模块 · 域规则（IB-20261229-029）。
 *
 * 行域核心规则（原 store 内联逻辑抽出为纯函数，UI 零依赖）：
 *   1. 行域不可叠加：重算/新建域框与相邻域冲突时按重叠较浅一侧
 *      水平避让；避让空间不足（小于最小宽）则放弃重算；
 *   2. 存量重复清理：级联合并重叠行域——保留锚点较多一方，
 *      成员并入、保留域取并集、基准继承。
 */

import type { JianpuDoc, JianpuRowDomain } from '@/domain/jianpu';
import { DOMAIN_MIN_SIZE, domainsOverlap } from './geometry';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 行域不可叠加：rect 与同页其他域相交时水平钳到最近空隙。
 * 返回 null 表示避让空间不足（调用方应保留原框）。
 */
export function clampRectToGaps(
  rect: Rect,
  others: JianpuRowDomain[],
  page: number,
  selfId?: string,
): Rect | null {
  let { x: rx, y: ry, w: rw, h: rh } = rect;
  for (const o of others) {
    if (o.id === selfId || o.page !== page) continue;
    if (!(ry < o.y + o.h && ry + rh > o.y)) continue; // 竖向不相交不冲突
    if (rx < o.x + o.w && rx + rw > o.x) {
      const leftPush = o.x + o.w - rx;
      const rightPush = rx + rw - o.x;
      if (leftPush <= rightPush) {
        const rightEdge = rx + rw;
        rx = o.x + o.w; // 向右避让：左缘推到对方右缘，右缘保持
        rw = rightEdge - rx;
      } else {
        rw = o.x - rx; // 向左避让：右缘缩到对方左缘
      }
    }
  }
  return rw >= DOMAIN_MIN_SIZE ? { x: rx, y: ry, w: rw, h: rh } : null;
}

export interface MergeOutcome {
  /** 合并次数（消掉的重叠域数） */
  merged: number;
  /** 并入保留域的锚点数 */
  movedAnchors: number;
  /** 被并掉的域 id → 最终保留域 id（已解析级联链，调用方重定向选中态） */
  redirect: Record<string, string>;
}

/**
 * 级联合并重叠行域（直接修改传入 doc，直到无重叠）：
 * 保留锚点较多一方（平手保留先创建者），另一方成员并入、域取并集、
 * 基准继承；选中 id 重定向由调用方处理。
 */
export function mergeOverlappingDomainsDoc(doc: JianpuDoc): MergeOutcome {
  let merged = 0;
  let movedAnchors = 0;
  const redirect: Record<string, string> = {};
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < doc.domains.length; i++) {
      for (let j = i + 1; j < doc.domains.length; j++) {
        const a = doc.domains[i];
        const b = doc.domains[j];
        if (a.page !== b.page || !domainsOverlap(a, b)) continue;
        const na = doc.anchors.filter((x) => x.domainId === a.id).length;
        const nb = doc.anchors.filter((x) => x.domainId === b.id).length;
        const keep = na >= nb ? a : b;
        const drop = keep === a ? b : a;
        const members = doc.anchors.filter((x) => x.domainId === drop.id);
        for (const m of members) m.domainId = keep.id;
        movedAnchors += members.length;
        if (!keep.baseAnchorId) keep.baseAnchorId = drop.baseAnchorId;
        // 保留域扩展为并集（两域本就相交，并集连续）
        const nx = Math.min(keep.x, drop.x);
        const ny = Math.min(keep.y, drop.y);
        keep.w = Math.max(keep.x + keep.w, drop.x + drop.w) - nx;
        keep.h = Math.max(keep.y + keep.h, drop.y + drop.h) - ny;
        keep.x = nx;
        keep.y = ny;
        doc.domains = doc.domains.filter((e) => e.id !== drop.id);
        redirect[drop.id] = keep.id;
        merged++;
        changed = true;
        break outer; // 索引已失效，重扫
      }
    }
  }
  // 解析级联链：A→B、B→C 收敛为 A→C（保留域本身又被合并的场景）
  for (const k of Object.keys(redirect)) {
    let t = redirect[k];
    while (redirect[t]) t = redirect[t];
    redirect[k] = t;
  }
  return { merged, movedAnchors, redirect };
}

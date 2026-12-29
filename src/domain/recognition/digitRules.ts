/**
 * 数字识别规则集（v1，IB-20261229-029）。
 * 从 jianpuDetect.ts 原样抽出：符号四分类阈值、谱行/独立内容判定、
 * 数字结构识别（jianpuOcr）。阈值已在真实简谱照片上验证
 * （IB-20261229-002/004/005/006），迁移时不改任何数值。
 */
import { ocrDigitAt } from '../jianpuOcr';
import type {
  DetectLineKind,
  LabelCtx,
  LineClassStats,
  LineFullStats,
  RecognizeRules,
  TokenClassCtx,
  TokenGeo,
  TokenKind,
} from './types';

export const digitRules: RecognizeRules = {
  id: 'digits-v1',
  describe: '简谱音符数字识别（1-7/0 + 小点/小节线/延时线区分）',

  classifyToken(t: TokenGeo, ctx: TokenClassCtx): TokenKind {
    const { medW, medH } = ctx;
    const wd = t.width;
    const ht = t.height;
    if (wd < medW * 0.45 && ht < medH * 0.5) return 'dot';
    if (wd <= medW * 0.3 && ht >= medH * 0.85) return 'bar';
    if (ht < medH * 0.5 && wd >= medW * 0.7) return 'dash';
    return 'digit';
  },

  isLikelyNote(s: LineClassStats): boolean {
    // 谱行判定：有连线行 / 下方紧邻下划线带（印刷谱下划线与数字间有细缝，
    // 会单独成带被拒收）/ 宽高比中位数偏窄，且数字符号 ≥ 6
    return (s.hasLine || s.underlineBelow || s.medianAspect < 0.85) && s.digitCount >= 6;
  },

  classifyLine(s: LineFullStats): DetectLineKind {
    if (s.likelyNote) return 'note';
    // 独立内容（调号/拍号/速度块，如「1 = A  4/4  ♩ = 88」）启发式：
    // 非谱行、符号不多、栏内横向跨度小，且位于页面上部或含宽扁符号
    if (s.allowMeta) {
      if (s.tokenCount <= 12 && s.hSpan < 0.6 && (s.rowCenter < 0.3 || s.hasWideFlat)) {
        return 'meta';
      }
    }
    return 'text';
  },

  labelToken(c: LabelCtx): string | undefined {
    if (c.kind !== 'digit') return undefined;
    return ocrDigitAt(c.bin, c.w, c.x0, c.y0, c.x1, c.y1) || undefined;
  },
};

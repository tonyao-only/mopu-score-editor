/**
 * 简谱识别 Worker：接收缩放后 RGBA 像素，返回归一化版面行/符号框。
 */
import { detectLines } from '@/domain/jianpuDetect';

interface DetectRequest {
  width: number;
  height: number;
  /** RGBA 像素缓冲（transferable） */
  rgba: ArrayBuffer;
}

const ctx = self as unknown as {
  addEventListener: (t: 'message', cb: (e: MessageEvent) => void) => void;
  postMessage: (msg: unknown) => void;
};

ctx.addEventListener('message', (e: MessageEvent<DetectRequest>) => {
  const { width, height, rgba } = e.data;
  try {
    const pixels = new Uint8ClampedArray(rgba);
    const lines = detectLines(width, height, pixels);
    ctx.postMessage({ ok: true, lines });
  } catch (err) {
    ctx.postMessage({ ok: false, message: String(err) });
  }
});

/**
 * 识别客户端：把 ImageData 交给 Worker 分析（buffer 转移，一次性使用）。
 */
import type { DetectResultLine } from './jianpuDetect';

export function runDetect(img: ImageData): Promise<DetectResultLine[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('../workers/jianpuDetect.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.addEventListener(
      'message',
      (e: MessageEvent<{ ok: boolean; lines?: DetectResultLine[]; message?: string }>) => {
        worker.terminate();
        if (e.data.ok && e.data.lines) resolve(e.data.lines);
        else reject(new Error(e.data.message || '识别失败'));
      },
      { once: true },
    );
    worker.addEventListener(
      'error',
      (e) => {
        worker.terminate();
        reject(new Error(e.message || '识别 Worker 加载失败'));
      },
      { once: true },
    );
    const rgba = img.data.buffer;
    worker.postMessage(
      { width: img.width, height: img.height, rgba },
      [rgba],
    );
  });
}

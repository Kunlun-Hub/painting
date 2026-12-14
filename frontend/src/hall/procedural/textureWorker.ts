/**
 * 程序化贴图后台生成 Worker：
 * 在独立线程中计算 FBM 噪声与 heightToNormal，通过 Transferable ArrayBuffer
 * 零拷贝回传主线程，避免首次进厅主线程卡顿 1–3 秒。
 */
import { generateProceduralTexturePixels } from './textures';

interface WorkerRequest {
  id: number;
  key: string;
  maxSize?: number;
  includeNormal?: boolean;
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { id, key, maxSize, includeNormal = true } = event.data;
  try {
    const result = generateProceduralTexturePixels(key, maxSize, includeNormal);
    if (!result) {
      ctx.postMessage({ id, key, size: 0, error: 'UNKNOWN_RECIPE' });
      return;
    }
    const colorBuffer = result.color.buffer;
    const normalBuffer = result.normal ? result.normal.buffer : null;
    const transfer: Transferable[] = [colorBuffer];
    if (normalBuffer) transfer.push(normalBuffer);
    ctx.postMessage(
      {
        id,
        key,
        size: result.size,
        colorBuffer,
        normalBuffer,
      },
      transfer,
    );
  } catch (error) {
    ctx.postMessage({
      id,
      key,
      size: 0,
      error: error instanceof Error ? error.message : 'WORKER_ERROR',
    });
  }
};

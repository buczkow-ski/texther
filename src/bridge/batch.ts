// spec: ARCHITECTURE §3.1 (chunked DOM writes with cancellation and partial count reporting)
import { HostError } from './errors';

export interface BatchResult {
  applied: number;
  total: number;
  cancelled: boolean;
}

export async function runBatched<T>(
  ops: readonly T[],
  chunkSize: number,
  exec: (slice: T[]) => Promise<void>,
  opts?: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    throwOnCancel?: boolean;
  },
): Promise<BatchResult> {
  const size = Math.max(1, Math.floor(chunkSize));
  const total = ops.length;
  let applied = 0;

  for (let i = 0; i < total; i += size) {
    if (opts?.signal?.aborted) {
      if (opts.throwOnCancel) {
        throw new HostError('CANCELLED', `Batch cancelled after ${applied}/${total} ops`);
      }
      return { applied, total, cancelled: true };
    }
    const slice = ops.slice(i, i + size);
    await exec(slice);
    applied += slice.length;
    opts?.onProgress?.(applied, total);
  }

  return { applied, total, cancelled: false };
}

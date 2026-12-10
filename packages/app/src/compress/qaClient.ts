// One shared worker that checks pictures one at a time. Without workers it runs on the main thread in small steps.
import { inspectQuality, type Quality } from './qa';
import type { QaReply } from './qaWorker';

let worker: Worker | null = null;
let broken = typeof Worker === 'undefined';
let counter = 0;
const waiting = new Map<number, (reply: QaReply) => void>();

function start(): Worker | null {
  if (broken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./qaWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<QaReply>) => {
      waiting.get(event.data.id)?.(event.data);
      waiting.delete(event.data.id);
    };
    worker.onerror = () => {
      broken = true;
      worker = null;
      for (const done of waiting.values()) done({ id: -1, error: 'WORKER' });
      waiting.clear();
    };
    return worker;
  } catch {
    broken = true;
    return null;
  }
}

/** Never throws: a picture that can't be checked simply gets no advice. */
export async function qualityOf(bytes: Uint8Array): Promise<Quality | null> {
  const w = start();
  if (w) {
    const id = ++counter;
    const reply = await new Promise<QaReply>((resolve) => {
      waiting.set(id, resolve);
      w.postMessage({ id, bytes: new Uint8Array(bytes) });
    });
    if (reply.error !== 'WORKER') return reply.quality ?? null;
  }
  return inspectQuality(bytes).catch(() => null);
}

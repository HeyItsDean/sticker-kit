// Looks at a picture's frames off the main thread (flash, first frame, loop), so checking a sticker never stalls the screen.
import { inspectQuality, type Quality } from './qa';

export interface QaReply {
  id: number;
  quality?: Quality | null;
  error?: string;
}

self.onmessage = async (event: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  const { id, bytes } = event.data;
  try {
    (self as unknown as Worker).postMessage({ id, quality: await inspectQuality(bytes) } satisfies QaReply);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: (error as Error).message } satisfies QaReply);
  }
};

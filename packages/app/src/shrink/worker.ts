// Runs the shrinking off the main thread, so the screen stays smooth and a long GIF can't freeze the app.
import { shrink } from './engine';

interface Job {
  id: number;
  bytes: Uint8Array;
  animated: boolean;
  target: Parameters<typeof shrink>[2];
}

self.onmessage = async (event: MessageEvent<Job>) => {
  const { id, bytes, animated, target } = event.data;
  try {
    const result = await shrink(bytes, animated, target);
    const transfer = result.bytes ? [result.bytes.buffer as ArrayBuffer] : [];
    (self as unknown as Worker).postMessage({ id, result }, transfer);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: (error as Error).message });
  }
};

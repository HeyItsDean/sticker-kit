// The page's side of the tagging worker: start it when wanted, send pictures, get words back, stop it to free memory.

import { getInstalled } from './store';
import type { FromWorker, ToWorker } from './worker';

export interface Found {
  tags: string[];
  emoji: string[];
}

let worker: Worker | undefined;
let ready: Promise<{ emoji: boolean; emojiError?: string }> | undefined;
let next = 1;
const waiting = new Map<number, { ok(v: FromWorker): void; fail(e: Error): void }>();

function stop(reason: string) {
  worker?.terminate();
  worker = undefined;
  ready = undefined;
  for (const w of waiting.values()) w.fail(new Error(reason));
  waiting.clear();
}

/** Starts the worker with whatever is downloaded. Throws if the picture reader is not. */
export function start(): Promise<{ emoji: boolean; emojiError?: string }> {
  const have = getInstalled();
  if (!have.vision) return Promise.reject(new Error('The picture reader is not downloaded'));
  ready ??= new Promise((resolve, reject) => {
    const w = (worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
    w.onmessage = (event: MessageEvent<FromWorker>) => {
      const m = event.data;
      if (m.type === 'ready') resolve({ emoji: m.emoji, emojiError: m.emojiError });
      else if (m.type === 'failed') {
        reject(new Error(m.message));
        stop(m.message);
      } else if (m.type === 'error') waiting.get(m.id)?.fail(new Error(m.message));
      else waiting.get(m.id)?.ok(m);
    };
    w.onerror = (e) => {
      reject(new Error(e.message || 'The tagging worker stopped'));
      stop('The tagging worker stopped');
    };
    const load: ToWorker = { type: 'load', vision: have.vision?.version, emoji: have.emoji?.version };
    w.postMessage(load);
  });
  ready.catch(() => {
    ready = undefined;
  });
  return ready;
}

type Request = { type: 'tag'; pixels: Float32Array } | { type: 'text'; text: string };

function ask(message: Request, transfer: Transferable[] = []): Promise<FromWorker> {
  return new Promise((ok, fail) => {
    if (!worker) return fail(new Error('Smart tags is not running'));
    const id = next++;
    waiting.set(id, { ok: (v) => (waiting.delete(id), ok(v)), fail: (e) => (waiting.delete(id), fail(e)) });
    worker.postMessage({ ...message, id } as ToWorker, transfer);
  });
}

/** Words and emoji for a picture already turned into numbers. */
export async function tagPicture(pixels: Float32Array): Promise<Found> {
  await start();
  const reply = await ask({ type: 'tag', pixels }, [pixels.buffer]);
  if (reply.type !== 'tagged') throw new Error('Unexpected answer');
  return { tags: reply.tags.map((t) => t.word), emoji: reply.emoji };
}

/** Emoji for words a person wrote. */
export async function emojiForWords(words: string[]): Promise<string[]> {
  await start();
  const reply = await ask({ type: 'text', text: words.join(',') });
  return reply.type === 'suggested' ? reply.emoji : [];
}

/** Shuts the worker down, which gives its memory back. Starts again on the next use. */
export const release = () => stop('Smart tags stopped');

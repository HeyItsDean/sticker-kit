// Runs the models away from the page, so scrolling stays smooth while a library is being read.
// Pictures arrive already turned into numbers; only words and emoji go back.

import { EmojiEngine, VisionEngine, emojiFor, type EmojiFiles, type OrtLike, type VisionFiles } from './engine';
import { readCached, TABLE_CACHE } from './store';
import { VOCAB_VERSION } from './vocab';

export type ToWorker =
  | { type: 'load'; vision?: number; emoji?: number }
  | { type: 'tag'; id: number; pixels: Float32Array }
  | { type: 'text'; id: number; text: string };

export type FromWorker =
  | { type: 'ready'; vision: boolean; emoji: boolean; emojiError?: string }
  | { type: 'failed'; message: string }
  | { type: 'tagged'; id: number; tags: { word: string; score: number }[]; emoji: string[] }
  | { type: 'suggested'; id: number; emoji: string[] }
  | { type: 'error'; id: number; message: string };

let ortPromise: Promise<OrtLike> | undefined;
let vision: VisionEngine | null = null;
let finder: EmojiEngine | null = null;

function loadRuntime(): Promise<OrtLike> {
  ortPromise ??= (async () => {
    const [ort, { default: wasm }] = await Promise.all([import('onnxruntime-web/wasm'), import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')]);
    // More than one thread needs a cross-origin-isolated page, which the app does not ask for. When it is, use a few.
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    ort.env.wasm.wasmPaths = { wasm };
    return ort as unknown as OrtLike;
  })().catch((error) => {
    ortPromise = undefined;
    throw error;
  });
  return ortPromise;
}

const json = async (id: 'vision' | 'emoji', version: number, path: string) => JSON.parse(new TextDecoder().decode(await readCached(id, version, path)));
const OPTIONS = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };

async function loadVision(version: number, ort: OrtLike) {
  const files: VisionFiles = {
    vision: await readCached('vision', version, 'onnx/vision_model_quantized.onnx'),
    // The text half is only needed to make the word table once; fetch it lazily below.
    text: new Uint8Array(0),
    tokenizer: null,
  };
  const cache = await caches.open(TABLE_CACHE);
  const key = `vision/${version}/words-${VOCAB_VERSION}.bin`;
  const kept = await cache.match(key);
  const table = kept ? new Float32Array(await kept.arrayBuffer()) : null;
  if (!table) {
    files.text = await readCached('vision', version, 'onnx/text_model_quantized.onnx');
    files.tokenizer = await json('vision', version, 'tokenizer.json');
  }
  vision = await VisionEngine.load(ort, files, table, async (made) => {
    await cache.put(key, new Response(made.buffer.slice(made.byteOffset, made.byteOffset + made.byteLength) as ArrayBuffer));
  }, OPTIONS);
}

async function loadEmoji(version: number, ort: OrtLike) {
  const files: EmojiFiles = {
    model: await readCached('emoji', version, 'model.onnx'),
    tokenizer: await json('emoji', version, 'tokenizer.json'),
    metadata: await json('emoji', version, 'metadata.json'),
    vectors: await readCached('emoji', version, 'emoji_vectors.npy'),
  };
  finder = await EmojiEngine.load(ort, files, OPTIONS);
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);
  try {
    if (msg.type === 'load') {
      const ort = await loadRuntime();
      let emojiError: string | undefined;
      vision = null;
      finder = null;
      if (msg.vision !== undefined) await loadVision(msg.vision, ort);
      // A broken emoji model must not stop tagging: the built-in emoji still work.
      if (msg.emoji !== undefined) await loadEmoji(msg.emoji, ort).catch((e) => void (emojiError = String(e?.message ?? e)));
      post({ type: 'ready', vision: !!vision, emoji: !!finder, emojiError });
    } else if (msg.type === 'tag') {
      if (!vision) throw new Error('The picture reader is not loaded');
      const tags = vision.rank(await vision.embed(msg.pixels));
      post({ type: 'tagged', id: msg.id, tags, emoji: await emojiFor(tags, finder) });
    } else if (msg.type === 'text') {
      post({ type: 'suggested', id: msg.id, emoji: await emojiFor(msg.text.split(/[,\n]+/).filter(Boolean).map((word, i) => ({ word: word.trim(), score: 1 / (i + 1) })), finder) });
    }
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    if (msg.type === 'load') post({ type: 'failed', message });
    else post({ type: 'error', id: msg.id, message });
  }
};

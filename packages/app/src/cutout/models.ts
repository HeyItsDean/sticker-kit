// The subject-finding models, and how they are fetched.
//
// Fast ships inside the app. The others are downloaded the first time they are chosen and then kept on the device,
// so each is a one-off cost and works offline afterwards. All of them are variants of the U²-Net / IS-Net family
// that rembg and most open-source background removers use. See models/NOTICE.md for licences.

export type ModelId = 'fast' | 'balanced' | 'detailed' | 'illustration';

export interface CutoutModel {
  id: ModelId;
  label: string;
  note: string;
  /** File name under the models folder. Absent for the one that ships in the app. */
  file?: string;
  /** Download size in megabytes. */
  mb: number;
  /** The square size the network looks at. */
  side: number;
  mean: readonly [number, number, number];
  std: readonly [number, number, number];
}

const IMAGENET = { mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] } as const;
const HALF = { mean: [0.5, 0.5, 0.5], std: [1, 1, 1] } as const;

export const MODELS: CutoutModel[] = [
  { id: 'fast', label: 'Fast', note: 'Quick and light. Good for a clear subject.', mb: 5, side: 320, ...IMAGENET },
  { id: 'balanced', label: 'Balanced', note: 'Cleaner edges on most pictures.', file: 'silueta.onnx', mb: 44, side: 320, ...IMAGENET },
  { id: 'detailed', label: 'Detailed', note: 'Fine detail like hair and fur. Slower.', file: 'isnet-general.onnx', mb: 46, side: 1024, ...HALF },
  { id: 'illustration', label: 'Drawing', note: 'Cartoons, anime and drawings. Slower.', file: 'isnet-anime.onnx', mb: 44, side: 1024, ...HALF },
];

export const modelOf = (id: ModelId): CutoutModel => MODELS.find((m) => m.id === id)!;

/** Where downloadable models live: next to the app if it hosts them, otherwise the project's own site. */
export const HOSTED = 'https://sticker-kit-woad.vercel.app/models/';
const CACHE = 'sticker-kit-models';

const bases = () => {
  const here = typeof document !== 'undefined' ? new URL('models/', document.baseURI).href : '';
  return here && here !== HOSTED ? [here, HOSTED] : [HOSTED];
};

const usable = (response: Response) => response.ok && !(response.headers.get('content-type') ?? '').includes('text/html');

/** True once the model is on the device (or ships with the app), so choosing it costs no download. */
export async function isReady(model: CutoutModel): Promise<boolean> {
  if (!model.file) return true;
  try {
    return !!(await (await caches.open(CACHE)).match(model.file));
  } catch {
    return false;
  }
}

/** The model's bytes, from the device if kept, otherwise downloaded with progress (0–1) and kept. */
export async function downloadModel(model: CutoutModel, progress: (share: number) => void): Promise<Uint8Array> {
  const file = model.file!;
  let cache: Cache | undefined;
  try {
    cache = await caches.open(CACHE);
    const kept = await cache.match(file);
    if (kept) return new Uint8Array(await kept.arrayBuffer());
  } catch {
    // No cache storage here (a private window, say). It still works, it just downloads again next time.
  }

  let response: Response | undefined;
  for (const base of bases()) {
    try {
      const attempt = await fetch(base + file);
      if (usable(attempt)) {
        response = attempt;
        break;
      }
    } catch {
      // Try the next place.
    }
  }
  if (!response) throw new Error('The model could not be downloaded');

  const total = Number(response.headers.get('content-length')) || model.mb * 1e6;
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      progress(Math.min(1, got / total));
    }
  } else {
    chunks.push(new Uint8Array(await response.arrayBuffer()));
  }
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  // A truncated file would fail later with a baffling error, so it is refused here and not kept.
  if (bytes.length < model.mb * 1e6 * 0.9) throw new Error('The model download was cut short');
  try {
    await cache?.put(file, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }));
  } catch {
    // Not enough room to keep it. Fine.
  }
  return bytes;
}

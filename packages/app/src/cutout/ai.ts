// Finding the subject with a small neural network that runs on the device. Nothing is uploaded.
//
// The model is U²-Net-P (Apache-2.0, about 4.7 MB), the light version of the model that rembg and most
// browser background removers are built on. It ships with the app, so it also works offline.
// The runtime (onnxruntime-web, MIT) and the model are only fetched when someone first uses the tool.

import { largestPiece, type Mask } from './mask';

export const MODEL_SIDE = 320;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** RGBA pixels at MODEL_SIDE × MODEL_SIDE into the network's planar, normalised float input. */
export function toInput(rgba: Uint8ClampedArray): Float32Array {
  const plane = MODEL_SIDE * MODEL_SIDE;
  const out = new Float32Array(plane * 3);
  // The network was trained on colours scaled by the brightest pixel, as rembg does.
  let max = 1;
  for (let i = 0; i < plane; i++) max = Math.max(max, rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) out[c * plane + i] = (rgba[i * 4 + c] / max - MEAN[c]) / STD[c];
  }
  return out;
}

/** The network's raw answer to a 0–255 mask, stretched so the most and least confident pixels hit both ends. */
export function fromOutput(raw: ArrayLike<number>): Mask {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    low = Math.min(low, raw[i]);
    high = Math.max(high, raw[i]);
  }
  const span = high - low || 1;
  const mask = new Uint8ClampedArray(raw.length);
  for (let i = 0; i < raw.length; i++) mask[i] = ((raw[i] - low) / span) * 255;
  return mask;
}

type Ort = typeof import('onnxruntime-web/wasm');
type Session = import('onnxruntime-web/wasm').InferenceSession;

let loading: Promise<{ ort: Ort; session: Session }> | undefined;

/** Load the runtime and model once. A failure is not remembered, so the next try starts again. */
function ready() {
  loading ??= (async () => {
    const [ort, { default: wasm }, { default: model }] = await Promise.all([
      import('onnxruntime-web/wasm'),
      import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url'),
      import('./models/u2netp.onnx?url'),
    ]);
    // One thread: more needs a cross-origin-isolated page, which a sticker app does not need to ask for.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm };
    const bytes = new Uint8Array(await (await fetch(model)).arrayBuffer());
    const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { ort, session };
  })().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/** Start loading ahead of a tap, so the first cut feels quick. Safe to ignore the result. */
export const warmUp = () => void ready().catch(() => undefined);

/**
 * A keep-mask for the picture at its own size, from the subject the network found.
 * `source` is any drawable; the mask is `width` × `height`.
 */
export async function findSubject(source: CanvasImageSource, width: number, height: number): Promise<Mask> {
  const { ort, session } = await ready();

  const small = document.createElement('canvas');
  small.width = small.height = MODEL_SIDE;
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  // A transparent picture is flattened on white, which is what the network saw in training.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, MODEL_SIDE, MODEL_SIDE);
  ctx.drawImage(source, 0, 0, MODEL_SIDE, MODEL_SIDE);
  const input = new ort.Tensor('float32', toInput(ctx.getImageData(0, 0, MODEL_SIDE, MODEL_SIDE).data), [1, 3, MODEL_SIDE, MODEL_SIDE]);

  const results = await session.run({ [session.inputNames[0]]: input });
  const raw = (results[session.outputNames[0]] as { data: Float32Array }).data;
  const coarse = fromOutput(raw);

  // Stretch the coarse mask to the picture's size. The canvas does the smooth scaling.
  const gray = ctx.createImageData(MODEL_SIDE, MODEL_SIDE);
  for (let i = 0; i < coarse.length; i++) gray.data[i * 4 + 3] = coarse[i];
  ctx.clearRect(0, 0, MODEL_SIDE, MODEL_SIDE);
  ctx.putImageData(gray, 0, 0);
  const full = document.createElement('canvas');
  full.width = width;
  full.height = height;
  const fullCtx = full.getContext('2d', { willReadFrequently: true })!;
  fullCtx.imageSmoothingQuality = 'high';
  fullCtx.drawImage(small, 0, 0, width, height);
  const pixels = fullCtx.getImageData(0, 0, width, height).data;
  const mask = new Uint8ClampedArray(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = pixels[i * 4 + 3];
  return largestPiece(mask, width, height);
}

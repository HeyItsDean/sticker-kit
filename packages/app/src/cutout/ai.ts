// Finding the subject with a small neural network that runs on the device. Nothing is uploaded.
//
// The default model is U²-Net-P (Apache-2.0, about 4.7 MB), the light version of the model that rembg and most
// browser background removers are built on. It ships with the app, so it also works offline.
// Others can be chosen and are downloaded once (see models.ts). The runtime (onnxruntime-web, MIT) and the
// model are only loaded when someone first uses the tool.

import { largestPiece, type Mask } from './mask';
import { downloadModel, modelOf, type ModelId } from './models';

/** RGBA pixels at side × side into the network's planar, normalised float input. */
export function toInput(rgba: Uint8ClampedArray, side = 320, mean: readonly number[] = [0.485, 0.456, 0.406], std: readonly number[] = [0.229, 0.224, 0.225]): Float32Array {
  const plane = side * side;
  const out = new Float32Array(plane * 3);
  // The networks were trained on colours scaled by the brightest pixel, as rembg does.
  let max = 1;
  for (let i = 0; i < plane; i++) max = Math.max(max, rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) out[c * plane + i] = (rgba[i * 4 + c] / max - mean[c]) / std[c];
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

let runtime: Promise<Ort> | undefined;
let current: { id: ModelId; session: Promise<Session> } | undefined;

/** The runtime, loaded once. A failure is not remembered, so the next try starts again. */
function loadRuntime() {
  runtime ??= (async () => {
    const [ort, { default: wasm }] = await Promise.all([import('onnxruntime-web/wasm'), import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')]);
    // One thread: more needs a cross-origin-isolated page, which a sticker app does not need to ask for.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm };
    return ort;
  })().catch((error) => {
    runtime = undefined;
    throw error;
  });
  return runtime;
}

/** Only one model is held at a time: they are large, and a phone has little memory to spare. */
function sessionFor(id: ModelId, progress: (share: number) => void): Promise<Session> {
  if (current?.id === id) return current.session;
  const model = modelOf(id);
  const session = (async () => {
    const [ort, bytes] = await Promise.all([
      loadRuntime(),
      model.file
        ? downloadModel(model, progress)
        : import('./models/u2netp.onnx?url').then(async ({ default: url }) => new Uint8Array(await (await fetch(url)).arrayBuffer())),
    ]);
    return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  })();
  current = { id, session };
  session.catch(() => {
    if (current?.session === session) current = undefined;
  });
  return session;
}

/** Start loading ahead of a tap, so the first cut feels quick. Only ever warms the bundled model. */
export const warmUp = () => void sessionFor('fast', () => undefined).catch(() => undefined);

/**
 * A keep-mask for the picture at its own size, from the subject the network found.
 * `source` is any drawable; the mask is `width` × `height`.
 */
export async function findSubject(
  source: CanvasImageSource,
  width: number,
  height: number,
  id: ModelId = 'fast',
  progress: (share: number) => void = () => undefined,
): Promise<Mask> {
  const model = modelOf(id);
  const [ort, session] = await Promise.all([loadRuntime(), sessionFor(id, progress)]);
  const side = model.side;

  const small = document.createElement('canvas');
  small.width = small.height = side;
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  // A transparent picture is flattened on white, which is what the networks saw in training.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, side, side);
  ctx.drawImage(source, 0, 0, side, side);
  const input = new ort.Tensor('float32', toInput(ctx.getImageData(0, 0, side, side).data, side, model.mean, model.std), [1, 3, side, side]);

  const results = await session.run({ [session.inputNames[0]]: input });
  const raw = (results[session.outputNames[0]] as { data: Float32Array }).data;
  const coarse = fromOutput(raw);

  // Stretch the coarse mask to the picture's size. The canvas does the smooth scaling.
  const gray = ctx.createImageData(side, side);
  for (let i = 0; i < coarse.length; i++) gray.data[i * 4 + 3] = coarse[i];
  ctx.clearRect(0, 0, side, side);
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

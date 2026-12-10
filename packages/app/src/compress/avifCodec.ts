// AVIF, written by libavif/aom compiled to WebAssembly (the jSquash build). It is large (about 3.5 MB), so it is loaded
// only the first time someone asks for an AVIF, and only in the worker. The single-thread build is used on purpose: the
// multi-thread build needs cross-origin isolation that the extension, the desktop app and the Android app do not have.

export interface AvifOptions {
  /** 0 (worst) to 100 (best). */
  quality: number;
  /** 0 slowest and smallest, 10 fastest. */
  speed: number;
  /** 3 is full-resolution colour, which keeps sharp artwork clean; 1 is smaller for photos. */
  subsample: number;
}

type Encode = (rgba: Uint8ClampedArray, width: number, height: number, options: AvifOptions) => Promise<Uint8Array>;

let ready: Promise<Encode> | null = null;

/** Tests have no browser to fetch the WebAssembly file, so they hand the encoder over here. */
export function loadAvifFrom(load: () => Promise<Encode>) {
  ready = load();
}

async function browserEncoder(): Promise<Encode> {
  const [{ default: factory }, { initEmscriptenModule }] = await Promise.all([import('@jsquash/avif/codec/enc/avif_enc.js'), import('@jsquash/avif/utils.js')]);
  const module = await initEmscriptenModule(factory);
  return encodeWith(module);
}

export function encodeWith(module: { encode(data: BufferSource, width: number, height: number, options: never): Uint8Array | null }): Encode {
  return async (rgba, width, height, o) => {
    const out = module.encode(new Uint8Array(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.length), width, height, {
      quality: o.quality,
      qualityAlpha: -1,
      denoiseLevel: 0,
      tileRowsLog2: 0,
      tileColsLog2: 0,
      speed: o.speed,
      subsample: o.subsample,
      chromaDeltaQ: false,
      sharpness: 0,
      enableSharpYUV: true,
      tune: 0,
      bitDepth: 8,
    } as never);
    if (!out) throw new Error('AVIF could not be made');
    // The module owns its memory, so the bytes are copied out.
    return new Uint8Array(out);
  };
}

export const avif = (): Promise<Encode> => (ready ??= browserEncoder());

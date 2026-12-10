// libwebp, compiled to WebAssembly (the jSquash build of Google's own encoder). It loads the first time it is needed.
// The same code runs in a worker, the extension, the Android app and tests, so every device gets the same result
// and nothing depends on what the browser's own canvas happens to support.

import type { EncodeOptions as Options } from '@jsquash/webp/meta';

export type WebpOptions = Partial<Options>;
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface Codec {
  encode(image: Pixels, options: WebpOptions): Promise<Uint8Array>;
  decode(bytes: Uint8Array): Promise<Pixels>;
}

let ready: Promise<Codec> | null = null;

/** Tests have no browser to fetch the WebAssembly files, so they hand them over here before anything runs. */
export function loadFrom(load: () => Promise<Codec>) {
  ready = load();
}

async function browserCodec(): Promise<Codec> {
  const [enc, dec] = await Promise.all([import('@jsquash/webp/encode'), import('@jsquash/webp/decode')]);
  return {
    async encode(image, options) {
      return new Uint8Array(await enc.default({ data: image.data, width: image.width, height: image.height, colorSpace: 'srgb' } as ImageData, options as Options));
    },
    async decode(bytes) {
      const out = await dec.default(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      return { data: out.data, width: out.width, height: out.height };
    },
  };
}

export const webp = (): Promise<Codec> => (ready ??= browserCodec());

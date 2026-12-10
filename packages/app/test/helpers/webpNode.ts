// libwebp needs its WebAssembly files fetched, which node can't do by URL, so tests load them from the package folder.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { loadFrom } from '../../src/compress/webpCodec';

const dir = dirname(createRequire(import.meta.url).resolve('@jsquash/webp/package.json'));

export function useNodeWebp() {
  loadFrom(async () => {
    const enc = await import('@jsquash/webp/encode');
    const dec = await import('@jsquash/webp/decode');
    const fast = true; // node 22 always has SIMD, which is the build the encoder picks
    const encWasm = await WebAssembly.compile(await readFile(join(dir, 'codec/enc', fast ? 'webp_enc_simd.wasm' : 'webp_enc.wasm')));
    const decWasm = await WebAssembly.compile(await readFile(join(dir, 'codec/dec/webp_dec.wasm')));
    await enc.init(encWasm);
    await dec.init(decWasm);
    return {
      async encode(image, options) {
        return new Uint8Array(await enc.default({ data: image.data, width: image.width, height: image.height, colorSpace: 'srgb' } as ImageData, options as never));
      },
      async decode(bytes) {
        const out = await dec.default(bytes.slice().buffer as ArrayBuffer);
        return { data: out.data, width: out.width, height: out.height };
      },
    };
  });
}

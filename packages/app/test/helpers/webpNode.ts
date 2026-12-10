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

// AVIF and the PNG optimiser are loaded the same way: from the package folder, not by URL.
import { loadAvifFrom, encodeWith } from '../../src/compress/avifCodec';
import { loadOptimiserFrom } from '../../src/compress/pngOptimize';

export function useNodeAvifAndPng() {
  const req = createRequire(import.meta.url);
  loadAvifFrom(async () => {
    const factory = (await import('@jsquash/avif/codec/enc/avif_enc.js')).default;
    const { initEmscriptenModule } = await import('@jsquash/avif/utils.js');
    const wasm = await WebAssembly.compile(await readFile(join(dirname(req.resolve('@jsquash/avif/package.json')), 'codec/enc/avif_enc.wasm')));
    return encodeWith((await initEmscriptenModule(factory, wasm)) as never);
  });
  loadOptimiserFrom(async () => {
    const mod = await import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js');
    mod.initSync(await readFile(join(dirname(req.resolve('@jsquash/oxipng/package.json')), 'codec/pkg/squoosh_oxipng_bg.wasm')) as never);
    return (png, level) => mod.optimise(png, level, false, false);
  });
}

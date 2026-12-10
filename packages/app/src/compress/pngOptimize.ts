// A lossless pass over a finished PNG (oxipng, compiled to WebAssembly): it tries the row filters and tighter deflate,
// shrinks the colour type and bit depth when the picture allows it (a 12-colour sprite becomes 4 bits a pixel) and drops
// colours nothing uses. The pixels do not change. About 0.25 MB, loaded the first time it is needed, in the worker only.

type Optimise = (png: Uint8Array, level: number) => Uint8Array;

let ready: Promise<Optimise> | null = null;

/** Tests have no browser to fetch the WebAssembly file, so they hand the optimiser over here. */
export function loadOptimiserFrom(load: () => Promise<Optimise>) {
  ready = load();
}

async function browserOptimiser(): Promise<Optimise> {
  // The single-thread build, imported directly so the multi-thread one (which needs cross-origin isolation) is not bundled.
  const mod = await import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js');
  await mod.default();
  return (png, level) => mod.optimise(png, level, false, false);
}

export const optimiser = (): Promise<Optimise> => (ready ??= browserOptimiser());

/** The PNG, made smaller without changing a pixel. The input is returned if the pass did not help or failed. */
export async function optimisePng(png: Uint8Array, level = 3): Promise<Uint8Array> {
  try {
    const run = await optimiser();
    const out = run(png, level);
    return out.length < png.length ? out : png;
  } catch {
    return png;
  }
}

// Settings for GIFs: how fast they play and how often they repeat. Both live in the GIF's own bookkeeping
// (each frame's delay, and one "repeat" note near the start), so they change without touching any picture
// data, and the result is a normal GIF everywhere.

export interface GifSettings {
  /** 1 plays as made, 2 twice as fast, 0.5 half as fast. */
  speed: number;
  /** 'keep' leaves the GIF's own setting. Otherwise: forever, or the number of times it plays in all. */
  loops: 'keep' | 'forever' | 1 | 2 | 3;
}

export const GIF_DEFAULTS: GifSettings = { speed: 1, loops: 'keep' };
export const GIF_SPEEDS = [0.5, 0.75, 1, 1.5, 2] as const;
export const GIF_LOOPS: { label: string; value: GifSettings['loops'] }[] = [
  { label: 'As made', value: 'keep' },
  { label: 'Forever', value: 'forever' },
  { label: 'Once', value: 1 },
  { label: 'Twice', value: 2 },
  { label: '3 times', value: 3 },
];

export const isPlainGif = (s: GifSettings) => s.speed === 1 && s.loops === 'keep';

export function normaliseGifSettings(raw: unknown): GifSettings {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const speed = typeof saved.speed === 'number' && saved.speed >= 0.1 && saved.speed <= 8 ? saved.speed : 1;
  const loops = GIF_LOOPS.some((l) => l.value === saved.loops) ? (saved.loops as GifSettings['loops']) : 'keep';
  return { speed, loops };
}

interface Layout {
  /** Where each frame's delay is stored (two bytes, little-endian, in hundredths of a second). */
  delays: number[];
  /** Where the repeat count's two bytes are, if the GIF says how often to repeat. */
  loopAt: number | null;
  /** Where the repeat note starts and how long it is, so it can be removed. */
  loopNote: [number, number] | null;
  /** Where a repeat note can be inserted: right after the header and colour table. */
  insertAt: number;
  frames: number;
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** Walks the GIF's blocks. Returns null for anything that is not a well-formed GIF. */
function layout(b: Uint8Array): Layout | null {
  if (b.length < 14 || !/^GIF8[79]a$/.test(ascii(b, 0, 6))) return null;
  const table = (flags: number) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  let at = 13 + table(b[10]);
  const insertAt = at;
  const out: Layout = { delays: [], loopAt: null, loopNote: null, insertAt, frames: 0 };

  const skipBlocks = (from: number): number => {
    let i = from;
    while (i < b.length) {
      if (b[i] === 0) return i + 1;
      i += b[i] + 1;
    }
    return -1;
  };

  while (at < b.length) {
    const kind = b[at];
    if (kind === 0x3b) return out.frames > 0 ? out : null;
    if (kind === 0x21) {
      const label = b[at + 1];
      if (label === 0xf9 && b[at + 2] === 4) {
        out.delays.push(at + 4);
      } else if (label === 0xff && b[at + 2] === 11 && ascii(b, at + 3, 11) === 'NETSCAPE2.0' && b[at + 14] === 3 && b[at + 15] === 1) {
        out.loopAt = at + 16;
        const end = skipBlocks(at + 14);
        if (end < 0) return null;
        out.loopNote = [at, end - at];
      }
      const end = skipBlocks(at + 2);
      if (end < 0) return null;
      at = end;
    } else if (kind === 0x2c) {
      out.frames++;
      const flags = b[at + 9];
      at += 10 + table(flags) + 1; // descriptor, local colour table, LZW code size
      const end = skipBlocks(at);
      if (end < 0) return null;
      at = end;
    } else {
      return null;
    }
  }
  return null;
}

export interface GifInfo {
  frames: number;
  /** Length of one play, in hundredths of a second. */
  duration: number;
  /** null: plays once. 0: repeats forever. Otherwise the number of repeats after the first play. */
  repeats: number | null;
}

export function gifInfo(bytes: Uint8Array): GifInfo | null {
  const found = layout(bytes);
  if (!found) return null;
  const delay = (at: number) => bytes[at] | (bytes[at + 1] << 8);
  return {
    frames: found.frames,
    duration: found.delays.reduce((sum, at) => sum + delay(at), 0),
    repeats: found.loopAt === null ? null : bytes[found.loopAt] | (bytes[found.loopAt + 1] << 8),
  };
}

/** Browsers show a delay under 2 hundredths of a second as 10, so a faster GIF never goes below 2. */
const FASTEST = 2;

/** The GIF with these settings applied. Returns the original bytes if they are not a readable GIF. */
export function applyGifSettings(original: Uint8Array, settings: GifSettings): Uint8Array {
  const found = layout(original);
  if (!found || isPlainGif(settings)) return original;

  const bytes = new Uint8Array(original);
  if (settings.speed !== 1) {
    for (const at of found.delays) {
      const was = bytes[at] | (bytes[at + 1] << 8);
      // A delay of 0 or 1 already plays as 10, so it is the speed that is changed from there.
      const base = was < FASTEST ? 10 : was;
      const next = Math.min(65535, Math.max(FASTEST, Math.round(base / settings.speed)));
      bytes[at] = next & 255;
      bytes[at + 1] = next >> 8;
    }
  }
  if (settings.loops === 'keep') return bytes;

  // "Once" is a GIF with no repeat note. Anything else needs one, saying how many times to repeat after the first play.
  const repeats = settings.loops === 'forever' ? 0 : settings.loops - 1;
  if (settings.loops === 1) {
    if (!found.loopNote) return bytes;
    const [from, length] = found.loopNote;
    return Uint8Array.from([...bytes.subarray(0, from), ...bytes.subarray(from + length)]);
  }
  if (found.loopAt !== null) {
    bytes[found.loopAt] = repeats & 255;
    bytes[found.loopAt + 1] = repeats >> 8;
    return bytes;
  }
  const note = Uint8Array.from([0x21, 0xff, 11, ...Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)), 3, 1, repeats & 255, repeats >> 8, 0]);
  const out = new Uint8Array(bytes.length + note.length);
  out.set(bytes.subarray(0, found.insertAt));
  out.set(note, found.insertAt);
  out.set(bytes.subarray(found.insertAt), found.insertAt + note.length);
  return out;
}

/** The first frame as a still PNG. Needs a browser. */
export async function firstFrame(picture: Uint8Array, mime = 'image/gif'): Promise<Uint8Array> {
  if (mime.startsWith('video/')) {
    const { videoFrame } = await import('./video/frames');
    return videoFrame(picture, mime as 'video/mp4' | 'video/webm');
  }
  const bitmap = await createImageBitmap(new Blob([picture as Uint8Array<ArrayBuffer>], { type: mime }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  } finally {
    bitmap.close();
  }
}

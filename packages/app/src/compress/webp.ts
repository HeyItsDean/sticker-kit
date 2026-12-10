// The WebP file format, read and written by hand. Browsers can show an animated WebP but give no way to take its frames
// apart or put new ones together, so this does that part; the picture data inside each frame is left to libwebp.
// Pure byte work, so it runs the same in a worker, in the extension and in tests.

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u24 = (b: Uint8Array, at: number) => u16(b, at) | (b[at + 2] << 16);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;
const tag = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

export interface WebpFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Milliseconds. */
  duration: number;
  /** True: the frame is mixed over what is there. False: it replaces it. */
  blend: boolean;
  /** True: the frame's area is cleared to transparent once it has been shown. */
  dispose: boolean;
  /** The frame's chunks as stored: an optional ALPH, then VP8 or VP8L, each with its 8 byte header and padding. */
  data: Uint8Array;
  lossless: boolean;
  hasAlpha: boolean;
}

export interface WebpFile {
  width: number;
  height: number;
  animated: boolean;
  /** 0 repeats forever. */
  loop: number;
  frames: WebpFrame[];
}

interface Chunk {
  type: string;
  at: number;
  size: number;
}

function chunks(b: Uint8Array, from: number, to: number): Chunk[] | null {
  const out: Chunk[] = [];
  for (let at = from; at + 8 <= to; ) {
    const size = u32(b, at + 4);
    if (at + 8 + size > to) return null;
    out.push({ type: tag(b, at), at: at + 8, size });
    at += 8 + size + (size & 1);
  }
  return out;
}

const slice = (b: Uint8Array, c: Chunk) => b.subarray(c.at - 8, c.at + c.size + (c.size & 1));

/** What kind of picture data a frame's chunks hold, and its size. */
function bitstream(b: Uint8Array, list: Chunk[]): { width: number; height: number; lossless: boolean; alpha: boolean } | null {
  const alph = list.some((c) => c.type === 'ALPH');
  for (const c of list) {
    if (c.type === 'VP8L' && c.size >= 5 && b[c.at] === 0x2f) {
      const bits = u32(b, c.at + 1);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, lossless: true, alpha: ((bits >>> 28) & 1) === 1 };
    }
    if (c.type === 'VP8 ' && c.size >= 10 && b[c.at + 3] === 0x9d && b[c.at + 4] === 0x01 && b[c.at + 5] === 0x2a) {
      return { width: u16(b, c.at + 6) & 0x3fff, height: u16(b, c.at + 8) & 0x3fff, lossless: false, alpha: alph };
    }
  }
  return null;
}

/** Reads a WebP, still or moving. A still comes back as a file with one frame. Returns null for anything damaged. */
export function parseWebp(b: Uint8Array): WebpFile | null {
  if (b.length < 20 || tag(b, 0) !== 'RIFF' || tag(b, 8) !== 'WEBP') return null;
  const end = Math.min(b.length, u32(b, 4) + 8);
  const list = chunks(b, 12, end);
  if (!list || !list.length) return null;
  const head = list[0];
  if (head.type === 'VP8X') {
    if (head.size < 10) return null;
    const width = u24(b, head.at + 4) + 1;
    const height = u24(b, head.at + 7) + 1;
    const animated = (b[head.at] & 0x02) !== 0;
    if (!animated) {
      const data = list.filter((c) => c.type === 'ALPH' || c.type === 'VP8 ' || c.type === 'VP8L');
      const info = bitstream(b, data);
      if (!info) return null;
      return { width, height, animated: false, loop: 0, frames: [{ x: 0, y: 0, width, height, duration: 0, blend: false, dispose: false, data: join(data.map((c) => slice(b, c))), lossless: info.lossless, hasAlpha: info.alpha }] };
    }
    const anim = list.find((c) => c.type === 'ANIM');
    const frames: WebpFrame[] = [];
    for (const c of list) {
      if (c.type !== 'ANMF' || c.size < 16 + 8) continue;
      const inner = chunks(b, c.at + 16, c.at + c.size);
      if (!inner) return null;
      const data = inner.filter((i) => i.type === 'ALPH' || i.type === 'VP8 ' || i.type === 'VP8L');
      const info = bitstream(b, data);
      if (!info) return null;
      const flags = b[c.at + 15];
      frames.push({
        x: u24(b, c.at) * 2,
        y: u24(b, c.at + 3) * 2,
        width: u24(b, c.at + 6) + 1,
        height: u24(b, c.at + 9) + 1,
        duration: u24(b, c.at + 12),
        blend: (flags & 2) === 0,
        dispose: (flags & 1) === 1,
        data: join(data.map((i) => slice(b, i))),
        lossless: info.lossless,
        hasAlpha: info.alpha,
      });
    }
    if (!frames.length) return null;
    return { width, height, animated: true, loop: anim && anim.size >= 6 ? u16(b, anim.at + 4) : 0, frames };
  }
  const data = list.filter((c) => c.type === 'VP8 ' || c.type === 'VP8L');
  const info = bitstream(b, data);
  if (!info) return null;
  return { width: info.width, height: info.height, animated: false, loop: 0, frames: [{ x: 0, y: 0, width: info.width, height: info.height, duration: 0, blend: false, dispose: false, data: join(data.map((c) => slice(b, c))), lossless: info.lossless, hasAlpha: info.alpha }] };
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const word = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
function le(n: number, bytes: number): number[] {
  return Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 255);
}
function chunk(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length + (payload.length & 1));
  out.set(word(type));
  out.set(le(payload.length, 4), 4);
  out.set(payload, 8);
  return out;
}
const riff = (parts: Uint8Array[]) => {
  const body = join(parts);
  return join([word('RIFF'), Uint8Array.from(le(body.length + 4, 4)), word('WEBP'), body]);
};

/** A file that holds one frame's picture data alone, so libwebp can decode it. */
export function frameFile(frame: Pick<WebpFrame, 'width' | 'height' | 'data' | 'hasAlpha'>): Uint8Array {
  const flags = frame.hasAlpha ? 0x10 : 0;
  return riff([chunk('VP8X', Uint8Array.from([flags, 0, 0, 0, ...le(frame.width - 1, 3), ...le(frame.height - 1, 3)])), frame.data]);
}

export interface NewFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  duration: number;
  blend: boolean;
  dispose: boolean;
  /** The chunks of a still WebP made by an encoder (see `stillParts`). */
  data: Uint8Array;
  hasAlpha: boolean;
}

/** Splits a still WebP written by an encoder into the parts that go inside an animation frame. */
export function stillParts(file: Uint8Array): { data: Uint8Array; hasAlpha: boolean; width: number; height: number; lossless: boolean } {
  const parsed = parseWebp(file);
  if (!parsed) throw new Error('The encoder gave a broken WebP');
  const f = parsed.frames[0];
  return { data: f.data, hasAlpha: f.hasAlpha, width: f.width, height: f.height, lossless: f.lossless };
}

/** Puts frames together as an animated WebP. A file with one frame is written as a plain still. */
export function buildWebp(width: number, height: number, loop: number, frames: NewFrame[]): Uint8Array {
  const alpha = frames.some((f) => f.hasAlpha);
  const x = chunk('VP8X', Uint8Array.from([0x02 | (alpha ? 0x10 : 0), 0, 0, 0, ...le(width - 1, 3), ...le(height - 1, 3)]));
  const anim = chunk('ANIM', Uint8Array.from([0, 0, 0, 0, ...le(loop, 2)]));
  const parts = frames.map((f) =>
    chunk('ANMF', join([Uint8Array.from([...le(f.x / 2, 3), ...le(f.y / 2, 3), ...le(f.width - 1, 3), ...le(f.height - 1, 3), ...le(Math.max(1, f.duration), 3), (f.blend ? 0 : 2) | (f.dispose ? 1 : 0)]), f.data])),
  );
  return riff([x, anim, ...parts]);
}

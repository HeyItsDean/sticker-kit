// A look inside short video files (MP4 and WebM): how big the picture is, how long it runs and whether it carries sound.
// Only the file's table of contents is read, never the pictures, so it is fast and safe on any bytes.

export interface VideoInfo {
  mime: 'video/mp4' | 'video/webm';
  ext: 'mp4' | 'webm';
  width: number;
  height: number;
  /** Null when the file does not say. */
  durationMs: number | null;
  hasAudio: boolean;
}

/** `audioOnly` asks for files that carry sound and no picture (an .m4a, an audio WebM) instead of video; they come back with width and height 0. */
export function inspectVideo(bytes: Uint8Array, audioOnly = false): VideoInfo | null {
  try {
    return mp4(bytes, audioOnly) ?? webm(bytes, audioOnly);
  } catch {
    return null;
  }
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const i32 = (b: Uint8Array, at: number) => (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3];
const u64 = (b: Uint8Array, at: number) => u32(b, at) * 0x100000000 + u32(b, at + 4);

// MP4 (ISO base media): a run of boxes, each "size, name, contents". The facts live under moov.

export interface Box {
  type: string;
  /** Where the whole box starts, header included. */
  start: number;
  /** Where the contents start and end. */
  from: number;
  to: number;
}

export function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at + 8 <= to && found.length < 200) {
    let size = u32(b, at);
    let head = 8;
    if (size === 1) {
      if (at + 16 > to) break;
      size = u64(b, at + 8);
      head = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < head || at + size > to) break;
    found.push({ type: ascii(b, at + 4, 4), start: at, from: at + head, to: at + size });
    at += size;
  }
  return found;
}

function mp4(b: Uint8Array, audioOnly: boolean): VideoInfo | null {
  if (b.length < 32 || ascii(b, 4, 4) !== 'ftyp') return null;
  const top = boxes(b, 0, b.length);
  const moov = top.find((box) => box.type === 'moov');
  if (!moov) return null;
  let durationMs: number | null = null;
  let width = 0;
  let height = 0;
  let hasVideo = false;
  let hasAudio = false;
  for (const box of boxes(b, moov.from, moov.to)) {
    if (box.type === 'mvhd' && box.to - box.from >= 20) {
      const version = b[box.from];
      const scale = version === 1 ? u32(b, box.from + 20) : u32(b, box.from + 12);
      const length = version === 1 ? u64(b, box.from + 24) : u32(b, box.from + 16);
      if (scale > 0) durationMs = Math.round((length / scale) * 1000);
    }
    if (box.type !== 'trak') continue;
    const parts = boxes(b, box.from, box.to);
    const mdia = parts.find((p) => p.type === 'mdia');
    const handler = mdia && boxes(b, mdia.from, mdia.to).find((p) => p.type === 'hdlr');
    const kind = handler && handler.to - handler.from >= 12 ? ascii(b, handler.from + 8, 4) : '';
    if (kind === 'soun') hasAudio = true;
    if (kind !== 'vide' || hasVideo) continue;
    const tkhd = parts.find((p) => p.type === 'tkhd');
    if (!tkhd) continue;
    const v1 = b[tkhd.from] === 1;
    const matrix = tkhd.from + (v1 ? 48 : 40);
    const size = tkhd.from + (v1 ? 88 : 76);
    if (tkhd.to < size + 8) continue;
    let w = u32(b, size) / 65536;
    let h = u32(b, size + 4) / 65536;
    // A phone video is often stored sideways with a turn recorded beside it.
    if (i32(b, matrix) === 0 && i32(b, matrix + 4) !== 0) [w, h] = [h, w];
    if (w > 0 && h > 0) {
      hasVideo = true;
      width = Math.round(w);
      height = Math.round(h);
    }
  }
  if (audioOnly) return !hasVideo && hasAudio ? { mime: 'video/mp4', ext: 'mp4', width: 0, height: 0, durationMs, hasAudio } : null;
  if (!hasVideo) return null;
  return { mime: 'video/mp4', ext: 'mp4', width, height, durationMs, hasAudio };
}

// WebM (Matroska): elements with a variable-length id and size.

export const ID = {
  ebml: 0x1a45dfa3,
  docType: 0x4282,
  segment: 0x18538067,
  info: 0x1549a966,
  scale: 0x2ad7b1,
  duration: 0x4489,
  tracks: 0x1654ae6b,
  entry: 0xae,
  type: 0x83,
  video: 0xe0,
  pixelWidth: 0xb0,
  pixelHeight: 0xba,
  cluster: 0x1f43b675,
};

/** Reads an element's id (marker bits kept) and size (marker removed). Size is -1 when unknown. */
export function head(b: Uint8Array, at: number, end: number): { id: number; size: number; data: number } | null {
  if (at >= end) return null;
  const idLen = Math.clz32(b[at]) - 24 + 1;
  if (idLen < 1 || idLen > 4 || at + idLen >= end) return null;
  let id = 0;
  for (let i = 0; i < idLen; i++) id = id * 256 + b[at + i];
  const sizeAt = at + idLen;
  const sizeLen = Math.clz32(b[sizeAt]) - 24 + 1;
  if (sizeLen < 1 || sizeLen > 8 || sizeAt + sizeLen > end) return null;
  let size = b[sizeAt] & (0xff >> sizeLen);
  let allOnes = size === 0xff >> sizeLen;
  for (let i = 1; i < sizeLen; i++) {
    size = size * 256 + b[sizeAt + i];
    if (b[sizeAt + i] !== 0xff) allOnes = false;
  }
  return { id, size: allOnes ? -1 : size, data: sizeAt + sizeLen };
}

function uint(b: Uint8Array, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to && i < from + 7; i++) n = n * 256 + b[i];
  return n;
}

function float(b: Uint8Array, from: number, to: number): number {
  const view = new DataView(b.buffer, b.byteOffset + from, to - from);
  return to - from === 8 ? view.getFloat64(0) : to - from === 4 ? view.getFloat32(0) : 0;
}

function webm(b: Uint8Array, audioOnly: boolean): VideoInfo | null {
  if (b.length < 32 || u32(b, 0) !== ID.ebml) return null;
  const first = head(b, 0, b.length);
  if (!first || first.size < 0) return null;
  let docType = '';
  for (let at = first.data; at < first.data + first.size; ) {
    const el = head(b, at, first.data + first.size);
    if (!el || el.size < 0) break;
    if (el.id === ID.docType) docType = ascii(b, el.data, el.size);
    at = el.data + el.size;
  }
  if (docType !== 'webm') return null;

  let scale = 1_000_000;
  let duration = 0;
  let width = 0;
  let height = 0;
  let hasAudio = false;
  let hasVideo = false;

  const tracks = (from: number, to: number) => {
    for (let at = from; at < to; ) {
      const el = head(b, at, to);
      if (!el || el.size < 0) return;
      const end = Math.min(to, el.data + el.size);
      if (el.id === ID.entry) {
        let kind = 0;
        let w = 0;
        let h = 0;
        for (let p = el.data; p < end; ) {
          const child = head(b, p, end);
          if (!child || child.size < 0) break;
          const childEnd = Math.min(end, child.data + child.size);
          if (child.id === ID.type) kind = uint(b, child.data, childEnd);
          if (child.id === ID.video) {
            for (let q = child.data; q < childEnd; ) {
              const dim = head(b, q, childEnd);
              if (!dim || dim.size < 0) break;
              const dimEnd = Math.min(childEnd, dim.data + dim.size);
              if (dim.id === ID.pixelWidth) w = uint(b, dim.data, dimEnd);
              if (dim.id === ID.pixelHeight) h = uint(b, dim.data, dimEnd);
              q = dimEnd;
            }
          }
          p = childEnd;
        }
        if (kind === 2) hasAudio = true;
        if (kind === 1 && !hasVideo && w > 0 && h > 0) {
          hasVideo = true;
          width = w;
          height = h;
        }
      }
      at = end;
    }
  };

  const segment = (from: number, to: number) => {
    for (let at = from; at < to; ) {
      const el = head(b, at, to);
      if (!el) return;
      // Pictures come after the tables that describe them, so there is nothing more to read.
      if (el.id === ID.cluster) return;
      const end = el.size < 0 ? to : Math.min(to, el.data + el.size);
      if (el.id === ID.info) {
        for (let p = el.data; p < end; ) {
          const child = head(b, p, end);
          if (!child || child.size < 0) break;
          const childEnd = Math.min(end, child.data + child.size);
          if (child.id === ID.scale) scale = uint(b, child.data, childEnd) || scale;
          if (child.id === ID.duration) duration = float(b, child.data, childEnd);
          p = childEnd;
        }
      }
      if (el.id === ID.tracks) tracks(el.data, end);
      at = end;
    }
  };

  for (let at = first.data + first.size; at < b.length; ) {
    const el = head(b, at, b.length);
    if (!el) break;
    const end = el.size < 0 ? b.length : Math.min(b.length, el.data + el.size);
    if (el.id === ID.segment) segment(el.data, end);
    at = end;
  }

  const durationMs = duration > 0 ? Math.round((duration * scale) / 1_000_000) : null;
  if (audioOnly) return !hasVideo && hasAudio ? { mime: 'video/webm', ext: 'webm', width: 0, height: 0, durationMs, hasAudio } : null;
  if (!hasVideo) return null;
  return { mime: 'video/webm', ext: 'webm', width, height, durationMs, hasAudio };
}

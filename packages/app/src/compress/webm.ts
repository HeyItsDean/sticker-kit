// A small WebM (Matroska) writer and reader, only as much as a video sticker needs: one VP9 video track, with the
// see-through channel stored the way ffmpeg and browsers expect it (a second VP9 stream riding in each block as a
// BlockAdditional, flagged by AlphaMode). Plain bytes in, plain bytes out, so it runs in a worker and in tests.

const ID = {
  ebml: 0x1a45dfa3,
  ebmlVersion: 0x4286,
  ebmlReadVersion: 0x42f7,
  ebmlMaxIdLength: 0x42f2,
  ebmlMaxSizeLength: 0x42f3,
  docType: 0x4282,
  docTypeVersion: 0x4287,
  docTypeReadVersion: 0x4285,
  segment: 0x18538067,
  info: 0x1549a966,
  timecodeScale: 0x2ad7b1,
  duration: 0x4489,
  muxingApp: 0x4d80,
  writingApp: 0x5741,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackUid: 0x73c5,
  trackType: 0x83,
  flagLacing: 0x9c,
  codecId: 0x86,
  defaultDuration: 0x23e383,
  video: 0xe0,
  audio: 0xe1,
  pixelWidth: 0xb0,
  pixelHeight: 0xba,
  alphaMode: 0x53c0,
  cluster: 0x1f43b675,
  timecode: 0xe7,
  simpleBlock: 0xa3,
  blockGroup: 0xa0,
  block: 0xa1,
  blockDuration: 0x9b,
  referenceBlock: 0xfb,
  blockAdditions: 0x75a1,
  blockMore: 0xa6,
  blockAddId: 0xee,
  blockAdditional: 0xa5,
  cues: 0x1c53bb6b,
  tags: 0x1254c367,
  seekHead: 0x114d9b74,
} as const;

// ---------------------------------------------------------------------------------------------
// Writing

const text = new TextEncoder();

const idBytes = (id: number): Uint8Array => {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return Uint8Array.from(out);
};

/** An element size as a variable-length integer, always 8 bytes so sizes can be filled in without a second pass. */
const size8 = (n: number): Uint8Array => {
  const out = new Uint8Array(8);
  out[0] = 0x01;
  let v = n;
  for (let i = 7; i >= 1; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  return out;
};

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const el = (id: number, ...payload: Uint8Array[]): Uint8Array => {
  const body = concat(payload);
  return concat([idBytes(id), size8(body.length), body]);
};

const uint = (id: number, n: number): Uint8Array => {
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return el(id, Uint8Array.from(bytes.length ? bytes : [0]));
};

const float64 = (id: number, n: number): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n);
  return el(id, b);
};

const str = (id: number, s: string): Uint8Array => el(id, text.encode(s));

/** A signed integer in as few bytes as hold it. */
const sint = (id: number, n: number): Uint8Array => {
  let len = 1;
  while (len < 6 && (n < -(2 ** (8 * len - 1)) || n >= 2 ** (8 * len - 1))) len++;
  const b = new Uint8Array(len);
  let v = n < 0 ? n + 2 ** (8 * len) : n;
  for (let i = len - 1; i >= 0; i--) {
    b[i] = v % 256;
    v = Math.floor(v / 256);
  }
  return el(id, b);
};

export interface WebmVideoFrame {
  /** Milliseconds from the start. */
  timeMs: number;
  durationMs: number;
  key: boolean;
  /** The colour picture, VP9. */
  data: Uint8Array;
  /** The see-through channel as a second VP9 picture, or null when the whole picture is solid. */
  alpha: Uint8Array | null;
}

export interface WebmOptions {
  width: number;
  height: number;
  frames: WebmVideoFrame[];
}

/** A finished .webm file: one VP9 video track, no audio. */
export function writeWebm({ width, height, frames }: WebmOptions): Uint8Array {
  if (!frames.length) throw new Error('No frames to write');
  const withAlpha = frames.some((f) => f.alpha);
  const last = frames[frames.length - 1];
  const durationMs = last.timeMs + last.durationMs;

  const header = el(
    ID.ebml,
    uint(ID.ebmlVersion, 1),
    uint(ID.ebmlReadVersion, 1),
    uint(ID.ebmlMaxIdLength, 4),
    uint(ID.ebmlMaxSizeLength, 8),
    str(ID.docType, 'webm'),
    uint(ID.docTypeVersion, 4),
    uint(ID.docTypeReadVersion, 2),
  );

  const info = el(ID.info, uint(ID.timecodeScale, 1_000_000), float64(ID.duration, durationMs), str(ID.muxingApp, 'Sticker Kit'), str(ID.writingApp, 'Sticker Kit'));

  const tracks = el(
    ID.tracks,
    el(
      ID.trackEntry,
      uint(ID.trackNumber, 1),
      uint(ID.trackUid, 1),
      uint(ID.trackType, 1),
      uint(ID.flagLacing, 0),
      str(ID.codecId, 'V_VP9'),
      el(ID.video, uint(ID.pixelWidth, width), uint(ID.pixelHeight, height), ...(withAlpha ? [uint(ID.alphaMode, 1)] : [])),
    ),
  );

  // A cluster holds blocks whose times are small offsets from the cluster's own, so a new one starts every few seconds.
  const clusters: Uint8Array[] = [];
  let start = 0;
  let body: Uint8Array[] = [];
  let previousTime = 0;
  const flush = () => {
    if (body.length) clusters.push(el(ID.cluster, uint(ID.timecode, Math.round(start)), ...body));
    body = [];
  };
  for (const [i, frame] of frames.entries()) {
    if (body.length && frame.timeMs - start > 10_000) flush();
    if (!body.length) start = frame.timeMs;
    const offset = Math.round(frame.timeMs) - Math.round(start);
    const head = Uint8Array.from([0x81, (offset >> 8) & 0xff, offset & 0xff, 0]);
    if (!frame.alpha) {
      head[3] = frame.key ? 0x80 : 0;
      body.push(el(ID.simpleBlock, head, frame.data));
    } else {
      // The alpha picture rides along as BlockAdditional 1. Only a keyframe may leave out the reference to the one before.
      const parts = [el(ID.block, head, frame.data), uint(ID.blockDuration, Math.max(1, Math.round(frame.durationMs)))];
      if (!frame.key && i > 0) parts.push(sint(ID.referenceBlock, Math.round(previousTime) - Math.round(frame.timeMs)));
      parts.push(el(ID.blockAdditions, el(ID.blockMore, uint(ID.blockAddId, 1), el(ID.blockAdditional, frame.alpha))));
      body.push(el(ID.blockGroup, ...parts));
    }
    previousTime = frame.timeMs;
  }
  flush();

  return concat([header, el(ID.segment, info, tracks, ...clusters)]);
}

// ---------------------------------------------------------------------------------------------
// Reading

export interface WebmTrack {
  number: number;
  /** 1 video, 2 audio, others rare. */
  type: number;
  codec: string;
  width: number;
  height: number;
  /** True when the track says its see-through channel is stored beside the picture. */
  alphaMode: boolean;
}

export interface WebmFile {
  tracks: WebmTrack[];
  /** The video track's frames in play order. */
  frames: WebmVideoFrame[];
  durationMs: number;
  /** Every block in the file, for counting audio. */
  blocks: number;
}

const MAX_FRAMES = 20_000;

interface Cursor {
  b: Uint8Array;
  at: number;
}

/** An element id with its length marker kept, as written in the spec. */
function readId(c: Cursor): number | null {
  const first = c.b[c.at];
  if (first === undefined || first === 0) return null;
  const len = Math.clz32(first) - 23;
  if (len > 4 || c.at + len > c.b.length) return null;
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + c.b[c.at + i];
  c.at += len;
  return v;
}

/** An element size, or -1 for "unknown", or null when the bytes run out. */
function readSize(c: Cursor): number | null {
  const first = c.b[c.at];
  if (first === undefined || first === 0) return null;
  const len = Math.clz32(first) - 23;
  if (c.at + len > c.b.length) return null;
  let v = first & (0xff >> len);
  let allOnes = v === 0xff >> len;
  for (let i = 1; i < len; i++) {
    const byte = c.b[c.at + i];
    if (byte !== 0xff) allOnes = false;
    v = v * 256 + byte;
  }
  c.at += len;
  return allOnes ? -1 : v;
}

const readUint = (b: Uint8Array): number => b.reduce((n, byte) => n * 256 + byte, 0);
const readSint = (b: Uint8Array): number => {
  const v = readUint(b);
  return b.length && b[0] & 0x80 ? v - 2 ** (8 * b.length) : v;
};
const readText = (b: Uint8Array): string => new TextDecoder().decode(b).replace(/\0+$/, '');

type Visit = (id: number, body: Uint8Array) => 'into' | 'skip';

/** Walks the elements between two positions, going into the ones `visit` asks for. Returns false when the file is cut off. */
function walk(b: Uint8Array, from: number, to: number, depth: number, visit: Visit): boolean {
  if (depth > 6) return false;
  const c: Cursor = { b, at: from };
  while (c.at < to) {
    const id = readId(c);
    const size = id === null ? null : readSize(c);
    if (id === null || size === null) return false;
    // An unknown size runs to the end of the parent (good enough for the segment and clusters of a finished file).
    const end = size === -1 ? to : c.at + size;
    if (end > to) return false;
    const body = b.subarray(c.at, end);
    if (visit(id, body) === 'into') {
      if (!walk(b, c.at, end, depth + 1, visit)) return false;
    }
    c.at = end;
  }
  return true;
}

/**
 * Reads a WebM file's tracks and the video frames. Null when it isn't a WebM or is cut short. The pictures are not
 * decoded here, so it is cheap enough to run for every file whose facts are checked.
 */
export function readWebm(b: Uint8Array): WebmFile | null {
  if (b.length < 32 || b[0] !== 0x1a || b[1] !== 0x45 || b[2] !== 0xdf || b[3] !== 0xa3) return null;
  const tracks: WebmTrack[] = [];
  let current: WebmTrack | null = null;
  let scale = 1_000_000;
  let clusterTime = 0;
  let blocks = 0;
  let videoTrack = -1;
  const frames: WebmVideoFrame[] = [];
  let docType = '';
  let over = false;

  const takeBlock = (body: Uint8Array, simple: boolean) => {
    blocks++;
    const c: Cursor = { b: body, at: 0 };
    const track = readSize(c);
    if (track === null || c.at + 3 > body.length) return null;
    const rel = readSint(body.subarray(c.at, c.at + 2));
    const flags = body[c.at + 2];
    return { track, timeMs: ((clusterTime + rel) * scale) / 1_000_000, key: simple ? !!(flags & 0x80) : false, data: body.subarray(c.at + 3) };
  };

  const add = (p: { track: number; timeMs: number; key: boolean; data: Uint8Array; duration: number | null; alpha: Uint8Array | null }) => {
    if (p.track !== videoTrack) return;
    if (frames.length >= MAX_FRAMES) {
      over = true;
      return;
    }
    frames.push({ timeMs: p.timeMs, durationMs: p.duration ?? 0, key: p.key, data: p.data, alpha: p.alpha });
  };

  const ok = walk(b, 0, b.length, 0, (id, body) => {
    switch (id) {
      case ID.ebml:
        walk(body, 0, body.length, 1, (cid, cbody) => {
          if (cid === ID.docType) docType = readText(cbody);
          return 'skip';
        });
        return 'skip';
      case ID.segment:
      case ID.info:
      case ID.tracks:
      case ID.video:
      case ID.blockAdditions:
        return 'into';
      case ID.trackEntry:
        current = { number: 0, type: 0, codec: '', width: 0, height: 0, alphaMode: false };
        tracks.push(current);
        return 'into';
      case ID.trackNumber:
        if (current) current.number = readUint(body);
        return 'skip';
      case ID.trackType:
        if (current) current.type = readUint(body);
        return 'skip';
      case ID.codecId:
        if (current) current.codec = readText(body);
        return 'skip';
      case ID.pixelWidth:
        if (current) current.width = readUint(body);
        return 'skip';
      case ID.pixelHeight:
        if (current) current.height = readUint(body);
        return 'skip';
      case ID.alphaMode:
        if (current) current.alphaMode = readUint(body) === 1;
        return 'skip';
      case ID.timecodeScale:
        scale = readUint(body) || scale;
        return 'skip';
      case ID.duration:
        return 'skip';
      case ID.cluster: {
        if (videoTrack < 0) videoTrack = tracks.find((t) => t.type === 1)?.number ?? -1;
        clusterTime = 0;
        return 'into';
      }
      case ID.timecode:
        clusterTime = readUint(body);
        return 'skip';
      case ID.simpleBlock: {
        const blk = takeBlock(body, true);
        if (blk) add({ ...blk, duration: null, alpha: null });
        return 'skip';
      }
      case ID.blockGroup: {
        let duration: number | null = null;
        let hasRef = false;
        let alpha: Uint8Array | null = null;
        let blk: ReturnType<typeof takeBlock> = null;
        walk(body, 0, body.length, 1, (cid, cbody) => {
          if (cid === ID.block) blk = takeBlock(cbody, false);
          else if (cid === ID.blockDuration) duration = readUint(cbody);
          else if (cid === ID.referenceBlock) hasRef = true;
          else if (cid === ID.blockAdditions) return 'into';
          else if (cid === ID.blockMore) {
            let addId = 0;
            let data: Uint8Array | null = null;
            walk(cbody, 0, cbody.length, 3, (mid, mbody) => {
              if (mid === ID.blockAddId) addId = readUint(mbody);
              else if (mid === ID.blockAdditional) data = mbody;
              return 'skip';
            });
            if (addId === 1) alpha = data;
          }
          return 'skip';
        });
        if (blk) {
          const got = blk as NonNullable<ReturnType<typeof takeBlock>>;
          add({ ...got, key: !hasRef, duration: duration === null ? null : (duration * scale) / 1_000_000, alpha });
        }
        return 'skip';
      }
      case ID.cues:
      case ID.tags:
      case ID.seekHead:
        return 'skip';
      default:
        return 'skip';
    }
  });
  if (!ok || over || docType !== 'webm' && docType !== 'matroska') return null;
  const video = tracks.find((t) => t.type === 1);
  if (!video || !frames.length) return null;

  // A frame with no stated length lasts until the next one starts; the last one repeats the one before.
  frames.sort((a, z) => a.timeMs - z.timeMs);
  for (const [i, f] of frames.entries()) {
    if (f.durationMs > 0) continue;
    f.durationMs = i + 1 < frames.length ? frames[i + 1].timeMs - f.timeMs : i > 0 ? frames[i - 1].durationMs : 33;
  }
  const end = frames[frames.length - 1].timeMs + frames[frames.length - 1].durationMs;
  return { tracks, frames, durationMs: Math.round(end - frames[0].timeMs), blocks };
}

// Takes private details out of MP4 and WebM files without re-encoding. Anything removed is blanked IN PLACE (an MP4 "free"
// box, a WebM "Void" element) so every offset the file keeps stays valid and the picture and sound are never touched.
//   MP4:  user data and metadata boxes (GPS "©xyz", Apple "keys/ilst", XMP, uuid), timed-metadata/subtitle/timecode
//         tracks (their samples are zeroed too), and the created/modified times in the headers.
//   WebM: Title, MuxingApp, WritingApp, DateUTC, segment ids and file names, Tags, Attachments, Chapters, track names.

import { boxes, head, ID, type Box } from './video';

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u64 = (b: Uint8Array, at: number) => u32(b, at) * 0x100000000 + u32(b, at + 4);

/** Boxes that only ever carry descriptions, locations or free text. */
const MP4_DROP = new Set(['udta', 'meta', 'uuid', 'XMP_', 'free', 'skip', 'wide', 'pnot', 'ilst', 'loci', 'Xtra']);
/** Track kinds that are not picture or sound: timed metadata (locations), subtitles, timecode. */
const TRACK_DROP = new Set(['meta', 'text', 'sbtl', 'subt', 'tmcd', 'gpmd', 'camm', 'priv']);

function blank(b: Uint8Array, box: Box): void {
  b.fill(0, box.from, box.to);
  b[box.start + 4] = 0x66; // f r e e
  b[box.start + 5] = 0x72;
  b[box.start + 6] = 0x65;
  b[box.start + 7] = 0x65;
}

function zeroTimes(b: Uint8Array, box: Box): void {
  const wide = b[box.from] === 1;
  const len = wide ? 16 : 8;
  if (box.to - box.from >= 4 + len) b.fill(0, box.from + 4, box.from + 4 + len);
}

/** Zeroes the sample data of a track, found through its chunk and sample tables. */
function zeroSamples(b: Uint8Array, trak: Box): void {
  const mdia = boxes(b, trak.from, trak.to).find((x) => x.type === 'mdia');
  const minf = mdia && boxes(b, mdia.from, mdia.to).find((x) => x.type === 'minf');
  const stbl = minf && boxes(b, minf.from, minf.to).find((x) => x.type === 'stbl');
  if (!stbl) return;
  const t = boxes(b, stbl.from, stbl.to);
  const stsz = t.find((x) => x.type === 'stsz');
  const stsc = t.find((x) => x.type === 'stsc');
  const stco = t.find((x) => x.type === 'stco' || x.type === 'co64');
  if (!stsz || !stsc || !stco) return;
  const fixed = u32(b, stsz.from + 4);
  const samples = u32(b, stsz.from + 8);
  const sizeAt = (i: number) => (fixed ? fixed : u32(b, stsz.from + 12 + i * 4));
  const runs = u32(b, stsc.from + 4);
  const chunks = u32(b, stco.from + 4);
  if (samples > 2_000_000 || chunks > 2_000_000 || runs > 2_000_000) return;
  const wide = stco.type === 'co64';
  let sample = 0;
  for (let c = 0; c < chunks; c++) {
    let per = 0;
    for (let r = 0; r < runs; r++) {
      if (u32(b, stsc.from + 8 + r * 12) <= c + 1) per = u32(b, stsc.from + 8 + r * 12 + 4);
    }
    let at = wide ? u64(b, stco.from + 8 + c * 8) : u32(b, stco.from + 8 + c * 4);
    for (let i = 0; i < per && sample < samples; i++, sample++) {
      const size = sizeAt(sample);
      if (at < b.length) b.fill(0, at, Math.min(b.length, at + size));
      at += size;
    }
  }
}

function mp4(input: Uint8Array): Uint8Array {
  const b = input.slice();
  for (const top of boxes(b, 0, b.length)) {
    if (top.type !== 'moov') {
      if (MP4_DROP.has(top.type)) blank(b, top);
      continue;
    }
    for (const box of boxes(b, top.from, top.to)) {
      if (box.type === 'mvhd') zeroTimes(b, box);
      else if (MP4_DROP.has(box.type)) blank(b, box);
      else if (box.type === 'trak') {
        const parts = boxes(b, box.from, box.to);
        const mdia = parts.find((p) => p.type === 'mdia');
        const mdiaParts = mdia ? boxes(b, mdia.from, mdia.to) : [];
        const hdlr = mdiaParts.find((p) => p.type === 'hdlr');
        const kind = hdlr && hdlr.to - hdlr.from >= 12 ? ascii(b, hdlr.from + 8, 4) : '';
        if (TRACK_DROP.has(kind)) {
          zeroSamples(b, box);
          blank(b, box);
          continue;
        }
        for (const part of parts) {
          if (part.type === 'tkhd') zeroTimes(b, part);
          else if (MP4_DROP.has(part.type)) blank(b, part);
        }
        for (const part of mdiaParts) {
          if (part.type === 'mdhd') zeroTimes(b, part);
          else if (part.type === 'udta' || part.type === 'meta' || part.type === 'uuid') blank(b, part);
        }
      }
    }
  }
  return b;
}

// --- WebM -------------------------------------------------------------------------------------------------------

const WEBM_SEGMENT_DROP = new Set([0x1254c367, 0x1941a469, 0x1043a770]); // Tags, Attachments, Chapters
const WEBM_INFO_DROP = new Set([0x7ba9, 0x4d80, 0x5741, 0x4461, 0x73a4, 0x7384, 0x3cb923, 0x3c83ab, 0x3eb923, 0x3e83bb, 0x4444]);
const WEBM_TRACK_DROP = new Set([0x536e]); // Name

/** Turns the bytes from `at` to `end` into one Void element (id 0xEC), which readers skip. */
function voidOut(b: Uint8Array, at: number, end: number): void {
  const n = end - at;
  if (n < 2) {
    b.fill(0, at, end);
    return;
  }
  let width = 1;
  while (n - 1 - width >= 2 ** (7 * width) - 1 && width < 8) width++;
  const payload = n - 1 - width;
  b[at] = 0xec;
  let rest = payload;
  for (let i = width - 1; i >= 0; i--) {
    b[at + 1 + i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  b[at + 1] |= 0x80 >> (width - 1);
  b.fill(0, at + 1 + width, end);
}

function walk(b: Uint8Array, from: number, to: number, visit: (id: number, at: number, data: number, end: number) => void): void {
  let at = from;
  for (let guard = 0; at < to && guard < 100_000; guard++) {
    const h = head(b, at, to);
    if (!h) return;
    const end = h.size < 0 ? to : h.data + h.size;
    if (end > to) return;
    visit(h.id, at, h.data, end);
    at = end;
  }
}

function webm(input: Uint8Array): Uint8Array {
  const b = input.slice();
  walk(b, 0, b.length, (id, _at, data, end) => {
    if (id !== ID.segment) return;
    walk(b, data, end, (cid, cat, cdata, cend) => {
      if (WEBM_SEGMENT_DROP.has(cid)) voidOut(b, cat, cend);
      else if (cid === ID.info) walk(b, cdata, cend, (iid, iat, _d, iend) => WEBM_INFO_DROP.has(iid) && voidOut(b, iat, iend));
      else if (cid === ID.tracks) {
        walk(b, cdata, cend, (eid, _eat, edata, eend) => {
          if (eid === ID.entry) walk(b, edata, eend, (tid, tat, _t, tend) => WEBM_TRACK_DROP.has(tid) && voidOut(b, tat, tend));
        });
      }
    });
  });
  return b;
}

/** The same video with its private details blanked out. Always a copy; the picture and sound are byte for byte the same. */
export function stripVideo(bytes: Uint8Array, mime: 'video/mp4' | 'video/webm'): Uint8Array {
  return mime === 'video/mp4' ? mp4(bytes) : webm(bytes);
}

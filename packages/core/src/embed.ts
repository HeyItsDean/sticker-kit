// Writes what the PERSON chose to say about a sticker into the file itself, as standard XMP (the same fields photo apps
// read): title, description (alt text), tags and emoji, creator, licence and source. Nothing else goes in: no dates,
// device, software, location, ids or any value the person did not set. Only called when they turn on "Write my tags into
// shared files". Works for PNG (iTXt), JPEG (APP1) and WebP (XMP chunk). GIF and video files are left as they are: their
// details travel in the pack manifest instead.
//
// EXTENSION POINT for provenance: add a new namespace block in `xmp()` below, fed ONLY from an explicit opt-in field that
// is coarse (country or region, never coordinates) and never a per-person identifier. See docs/PRIVACY.md.

import type { MediaInfo } from './media';
import { licenseById, type StickerMeta } from './meta';

export interface Described extends StickerMeta {
  name?: string;
  tags?: string[];
}

const encoder = new TextEncoder();
const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
const list = (kind: 'Bag' | 'Seq', items: string[]) => `<rdf:${kind}>${items.map((i) => `<rdf:li>${esc(i)}</rdf:li>`).join('')}</rdf:${kind}>`;
const lang = (text: string) => `<rdf:Alt><rdf:li xml:lang="x-default">${esc(text)}</rdf:li></rdf:Alt>`;

/** Whether there is anything worth writing. */
export const hasDescription = (d: Described): boolean => Boolean(d.name?.trim() || d.alt || d.author || d.license || d.sourceUrl || d.tags?.length || d.emoji?.length);

/** The XMP packet for what the person said. Only fields they set appear. */
export function xmp(d: Described): string {
  const fields: string[] = [];
  if (d.name?.trim()) fields.push(`<dc:title>${lang(d.name.trim())}</dc:title>`);
  if (d.alt) fields.push(`<dc:description>${lang(d.alt)}</dc:description>`);
  const subject = [...(d.tags ?? []), ...(d.emoji ?? [])];
  if (subject.length) fields.push(`<dc:subject>${list('Bag', subject)}</dc:subject>`);
  if (d.author) fields.push(`<dc:creator>${list('Seq', [d.author])}</dc:creator>`);
  const license = licenseById(d.license);
  if (license && license.id !== 'unknown') {
    fields.push(`<xmpRights:UsageTerms>${lang(license.label)}</xmpRights:UsageTerms>`);
    if (license.url) fields.push(`<xmpRights:WebStatement>${esc(license.url)}</xmpRights:WebStatement>`);
  }
  if (d.sourceUrl) fields.push(`<dc:source>${esc(d.sourceUrl)}</dc:source>`);
  return (
    '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/">' +
    fields.join('') +
    '</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
  );
}

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const text = (s: string) => Array.from(encoder.encode(s));

function join(parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p as ArrayLike<number>, at);
    at += p.length;
  }
  return out;
}

let crcTable: Uint32Array | null = null;
function crc32(data: ArrayLike<number>): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function intoPng(b: Uint8Array, packet: string): Uint8Array {
  const body = [...text('XML:com.adobe.xmp'), 0, 0, 0, 0, 0, ...text(packet)];
  const type = text('iTXt');
  const chunk = [...be32(body.length), ...type, ...body, ...be32(crc32([...type, ...body]))];
  const after = 8 + 12 + ((b[8] << 24) | (b[9] << 16) | (b[10] << 8) | b[11]); // past IHDR
  return join([b.subarray(0, after), chunk, b.subarray(after)]);
}

function intoJpeg(b: Uint8Array, packet: string): Uint8Array {
  const body = [...text('http://ns.adobe.com/xap/1.0/'), 0, ...text(packet)];
  if (body.length + 2 > 0xffff) return b;
  return join([b.subarray(0, 2), [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255], body, b.subarray(2)]);
}

function intoWebp(b: Uint8Array, packet: string, info: Pick<MediaInfo, 'width' | 'height'>): Uint8Array {
  const data = text(packet);
  const xmpChunk = [...text('XMP '), ...le32(data.length), ...data, ...(data.length & 1 ? [0] : [])];
  let body = b.subarray(12);
  if (String.fromCharCode(...body.subarray(0, 4)) === 'VP8X') {
    body = body.slice();
    body[8] |= 0x04;
  } else {
    const kind = String.fromCharCode(...body.subarray(0, 4));
    const alpha = kind === 'VP8L' ? (body[8 + 4] >> 4) & 1 : 0;
    const w = info.width - 1;
    const h = info.height - 1;
    const vp8x = [...text('VP8X'), ...le32(10), alpha ? 0x14 : 0x04, 0, 0, 0, w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255];
    body = join([vp8x, body]);
  }
  const all = join([text('WEBP'), body, xmpChunk]);
  return join([text('RIFF'), le32(all.length), all]);
}

/** The file with the person's own description written in. Unchanged for GIF and video, or when there is nothing to say. */
export function embedMeta(bytes: Uint8Array, info: Pick<MediaInfo, 'mime' | 'width' | 'height'>, described: Described): Uint8Array {
  if (!hasDescription(described)) return bytes;
  try {
    const packet = xmp(described);
    if (info.mime === 'image/png') return intoPng(bytes, packet);
    if (info.mime === 'image/jpeg') return intoJpeg(bytes, packet);
    if (info.mime === 'image/webp') return intoWebp(bytes, packet, info);
  } catch {
    // Never lose the picture over a description.
  }
  return bytes;
}

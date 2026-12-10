// What a sticker can say about itself besides its picture: emoji, a description for screen readers, who made it, under
// what terms it may be used, and where it came from. All optional. The name doubles as the title and tags already exist.

export interface StickerMeta {
  /** Up to three emoji that say what the sticker means. Signal, Telegram and WhatsApp packs want these. */
  emoji?: string[];
  /** What the picture shows, in a sentence, for people who can't see it. */
  alt?: string;
  author?: string;
  /** One of LICENSES by id. */
  license?: string;
  /** A web address, or a few words, saying where it came from. */
  sourceUrl?: string;
}

export const META_KEYS = ['emoji', 'alt', 'author', 'license', 'sourceUrl'] as const;

export const LICENSES = [
  { id: 'cc0', label: 'CC0 (public domain)', spdx: 'CC0-1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  { id: 'cc-by', label: 'CC BY', spdx: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  { id: 'cc-by-sa', label: 'CC BY-SA', spdx: 'CC-BY-SA-4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  { id: 'cc-by-nc', label: 'CC BY-NC', spdx: 'CC-BY-NC-4.0', url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
  { id: 'proprietary', label: 'All rights reserved', spdx: 'LicenseRef-Proprietary', url: '' },
  { id: 'unknown', label: 'Not sure', spdx: 'NOASSERTION', url: '' },
] as const;

export const licenseById = (id: string | undefined) => LICENSES.find((l) => l.id === id);

export const MAX_EMOJI = 3;
const LIMITS = { alt: 500, author: 120, sourceUrl: 500 };

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}|^[0-9#*]️?⃣$/u;

/** The emoji in some text, one entry each, no repeats, at most three. Letters and anything else are dropped. */
export function parseEmoji(text: string): string[] {
  const pieces = segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
  const found = pieces.filter((piece) => PICTOGRAPH.test(piece));
  return [...new Set(found)].slice(0, MAX_EMOJI);
}

const clip = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? Array.from(text).slice(0, max).join('') : undefined;
};

/** Keeps only the valid, tidied parts of something that should be metadata. Used for anything from outside. */
export function cleanMeta(raw: unknown): StickerMeta {
  const from = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: StickerMeta = {};
  if (Array.isArray(from.emoji)) {
    const emoji = parseEmoji(from.emoji.filter((e): e is string => typeof e === 'string').join(''));
    if (emoji.length) out.emoji = emoji;
  }
  const alt = clip(from.alt, LIMITS.alt);
  if (alt) out.alt = alt;
  const author = clip(from.author, LIMITS.author);
  if (author) out.author = author;
  if (typeof from.license === 'string' && licenseById(from.license)) out.license = from.license;
  const sourceUrl = clip(from.sourceUrl, LIMITS.sourceUrl);
  if (sourceUrl) out.sourceUrl = sourceUrl;
  return out;
}

/** The metadata a sticker record carries. */
export function metaOf(sticker: StickerMeta): StickerMeta {
  return cleanMeta(sticker);
}

/** Text a search should look through. */
export function metaSearchText(meta: StickerMeta): string[] {
  const license = licenseById(meta.license);
  return [...(meta.emoji ?? []), meta.alt ?? '', meta.author ?? '', license && license.id !== 'unknown' ? license.label : '', meta.sourceUrl ?? ''].filter(Boolean);
}

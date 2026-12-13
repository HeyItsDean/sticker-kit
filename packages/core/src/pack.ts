import { strFromU8 } from 'fflate';
import type { Library } from './library';
import { cleanMeta, LICENSES, META_KEYS, type StickerMeta } from './meta';
import { normalizeTags } from './search';
import type { ImportReport } from './types';

// The pack bundle: a ZIP with a canonical manifest.json at the top, a folder for each platform, a poster for each
// sticker and the master files the stickers came from. This file knows the manifest and how to read one back; making
// the platform files needs the picture engine and lives in the app.

export const BUNDLE_MANIFEST = 'manifest.json';
export const BUNDLE_SCHEMA = 1;

export interface BundleSticker {
  id: string;
  title: string;
  description: string;
  tags: string[];
  emoji: string[];
  animated: boolean;
  duration_ms: number;
  /** Where it came from: a web address or a few words. */
  source: string;
  /** Path of a still picture of the first frame. */
  poster: string;
  /** Path of each platform's file. */
  exports: Record<string, string>;
  // Extras that make the bundle importable again.
  /** Path of the sticker's own file (the master the platform files were made from). */
  file?: string;
  author?: string;
  /** SPDX id, or empty when not said. */
  license?: string;
  width?: number;
  height?: number;
}

export interface BundleManifest {
  schema_version: number;
  generator?: string;
  id: string;
  version: string;
  title: string;
  author: string;
  /** SPDX id for the whole pack, or MIXED when stickers differ. */
  license: string;
  language: string;
  created?: string;
  platforms?: string[];
  stickers: BundleSticker[];
  /** Collections as the library had them, by sticker id. */
  collections?: { name: string; members: string[] }[];
}

export const MIXED_LICENSE = 'MIXED';

export const spdxOf = (id: string | undefined): string => LICENSES.find((l) => l.id === id)?.spdx ?? '';
export const licenseIdOf = (spdx: unknown): string | undefined => (typeof spdx === 'string' ? LICENSES.find((l) => l.spdx === spdx)?.id : undefined);

export class BundleError extends Error {}

const text = (v: unknown): v is string => typeof v === 'string';
const list = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);

/** Reads a manifest from outside and says plainly what is wrong with it. */
export function parseBundleManifest(bytes: Uint8Array): BundleManifest {
  let data: any;
  try {
    data = JSON.parse(strFromU8(bytes));
  } catch {
    throw new BundleError('This pack’s manifest.json is damaged and can’t be read.');
  }
  if (typeof data?.schema_version !== 'number') throw new BundleError('This ZIP has a manifest.json that isn’t a sticker pack.');
  if (data.schema_version > BUNDLE_SCHEMA) throw new BundleError('This pack was made by a newer Sticker Kit. Update the app first.');
  if (!text(data.title) || !Array.isArray(data.stickers)) throw new BundleError('This pack’s manifest.json is incomplete.');
  const stickers: BundleSticker[] = [];
  for (const s of data.stickers) {
    if (!s || !text(s.id) || !text(s.title)) continue;
    const exports: Record<string, string> = {};
    if (s.exports && typeof s.exports === 'object') for (const [k, v] of Object.entries(s.exports)) if (text(v)) exports[k] = v;
    stickers.push({
      id: s.id,
      title: s.title,
      description: text(s.description) ? s.description : '',
      tags: list(s.tags) ? s.tags : [],
      emoji: list(s.emoji) ? s.emoji : [],
      animated: s.animated === true,
      duration_ms: typeof s.duration_ms === 'number' ? s.duration_ms : 0,
      source: text(s.source) ? s.source : '',
      poster: text(s.poster) ? s.poster : '',
      exports,
      ...(text(s.file) && { file: s.file }),
      ...(text(s.author) && { author: s.author }),
      ...(text(s.license) && { license: s.license }),
    });
  }
  const collections = Array.isArray(data.collections)
    ? data.collections.flatMap((c: any) => (c && text(c.name) && list(c.members) ? [{ name: c.name, members: c.members }] : []))
    : undefined;
  return {
    schema_version: data.schema_version,
    generator: text(data.generator) ? data.generator : undefined,
    id: text(data.id) ? data.id : '',
    version: text(data.version) ? data.version : '',
    title: data.title,
    author: text(data.author) ? data.author : '',
    license: text(data.license) ? data.license : '',
    language: text(data.language) ? data.language : '',
    stickers,
    ...(collections && { collections }),
  };
}

/** True when a ZIP's top-level manifest.json looks like one of ours rather than something else called manifest.json. */
export function looksLikeBundle(bytes: Uint8Array): boolean {
  try {
    const data = JSON.parse(strFromU8(bytes));
    return typeof data?.schema_version === 'number' && Array.isArray(data.stickers);
  } catch {
    return false;
  }
}

const clean = (path: string) => path.replace(/^\.\//, '');

/**
 * Brings a bundle's stickers into the library with what the manifest says about them, and its collections. A sticker
 * already in the library keeps what it has and only gains what it lacked. Paths in the manifest are only ever looked up
 * among the ZIP's own entries.
 */
export async function importBundle(lib: Library, entries: Record<string, Uint8Array>, manifest: BundleManifest): Promise<ImportReport> {
  const report: ImportReport = { added: [], existing: [], skipped: [] };
  const ids = new Map<string, string>();
  const packLicense = licenseIdOf(manifest.license);

  for (const saved of manifest.stickers) {
    const candidates = [saved.file, ...Object.values(saved.exports)].filter((p): p is string => !!p).map(clean);
    let result: ImportReport | null = null;
    for (const path of candidates) {
      const bytes = entries[path];
      if (!bytes) continue;
      const ext = path.slice(path.lastIndexOf('.') + 1);
      const tried = await lib.add([{ name: `${saved.title}.${ext}`, bytes }], { skipHome: true });
      if (tried.added.length || tried.existing.length) {
        result = tried;
        break;
      }
      result ??= tried;
    }
    if (!result) {
      report.skipped.push({ name: saved.title, reason: 'File is missing from the pack' });
      continue;
    }
    report.skipped.push(...result.skipped.map((s) => ({ ...s, name: saved.title })));
    const [added] = result.added;
    const id = added ?? result.existing[0];
    if (!id) continue;
    ids.set(saved.id, id);
    (added ? report.added : report.existing).push(id);

    const local = (await lib.file(id))!.sticker;
    const incoming: StickerMeta = cleanMeta({
      emoji: saved.emoji,
      alt: saved.description,
      author: saved.author,
      license: licenseIdOf(saved.license) ?? packLicense,
      sourceUrl: saved.source,
    });
    // A new sticker takes everything; one already here keeps its own words and only gains what it lacked.
    const fill: Record<string, unknown> = {};
    for (const key of META_KEYS) if (incoming[key] !== undefined && (added || local[key] === undefined)) fill[key] = incoming[key];
    const title = saved.title.trim();
    await lib.db.stickers.update(id, {
      ...fill,
      tags: normalizeTags([...local.tags, ...saved.tags]),
      ...(added && title ? { name: title } : {}),
      updatedAt: Date.now(),
    });
  }

  const groups = manifest.collections?.length ? manifest.collections : [{ name: manifest.title, members: manifest.stickers.map((s) => s.id) }];
  for (const group of groups) {
    if (!group.name.trim()) continue;
    const members = group.members.flatMap((m) => ids.get(m) ?? []);
    if (!members.length) continue;
    const collection = await lib.createCollection(group.name);
    await lib.addToCollection(collection.id, members);
    await lib.reorderCollection(collection.id, members);
  }
  await lib.ensureHomes([...report.added, ...report.existing]);
  return report;
}

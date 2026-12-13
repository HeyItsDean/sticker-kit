import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped, type Zippable } from 'fflate';
import { MAX_FILE_BYTES, type Library } from './library';
import { cleanEmoticon, isCategory, type Category } from './category';
import { cleanJourney, mergeJourney, type Hop } from './journey';
import { fromBase64, toBase64 } from './mask-codec';
import { inspectMedia } from './media';
import { cleanMeta, META_KEYS, type StickerMeta } from './meta';
import { stripMetadata } from './strip';
import { BUNDLE_MANIFEST, importBundle, looksLikeBundle, parseBundleManifest } from './pack';
import { normalizeTags } from './search';
import type { ImportOptions, ImportReport, IncomingFile, Recipe } from './types';

const MANIFEST = 'stickerkit.json';
const MB = 1024 * 1024;
// A plain ZIP comes from anywhere, so it gets tighter limits than our own backup.
const PLAIN_LIMITS = { entries: 5000, bytes: 500 * MB };
const BACKUP_LIMITS = { entries: 50_000, bytes: 2000 * MB };

interface ManifestSticker {
  id: string;
  name: string;
  hash: string;
  ext: string;
  tags: string[];
  favorite: boolean;
  createdAt: number;
  usedAt: number;
  /** Set for an emoticon: the text itself. The file is its picture. */
  text?: string;
  /** Emoji, description, author, license and source, when the sticker has any. */
  meta?: StickerMeta;
  /** The sticker's anonymous trail of countries (journey.ts, version 1), when it has one and it is allowed to travel. */
  journey?: Hop[];
  /** For an edited sticker: its original's hash and extension (the file is under originals/), and how it was edited. */
  source?: { hash: string; ext: string };
  recipe?: Omit<Recipe, 'mask'> & { mask?: { width: number; height: number; runs: string } };
}

interface Manifest {
  version: 1 | 2;
  stickers: ManifestSticker[];
  collections: { name: string; kind?: Category; members: string[] }[];
}

export interface ExportOptions {
  /** Share only these collections, with the stickers in them. Leave out for the whole library. */
  collectionIds?: string[];
  /**
   * Whether stickers' journeys go into the file. Kept in a backup. A one-time send turns it off for the collections
   * the person switched journeys off for (`quietCollections`), so nothing about them travels.
   */
  journey?: boolean;
  quietCollections?: readonly string[];
}

/**
 * Packs the library, or just some collections of it, into a ZIP that `importArchive` restores. A shared set of
 * collections is the same file format as a backup, so importing it never duplicates what the other library has.
 */
export async function exportBackup(lib: Library, options: ExportOptions = {}): Promise<Uint8Array> {
  const files: Zippable = {};
  const manifest: Manifest = { version: 2, stickers: [], collections: [] };
  const chosen = options.collectionIds && new Set(options.collectionIds);
  const inChosen = new Set<string>();
  const shared = (await lib.collections()).filter((c) => !chosen || chosen.has(c.id));
  const members = new Map<string, string[]>();
  for (const collection of shared) {
    const list = (await lib.list({ view: { type: 'collection', id: collection.id } })).map((s) => s.id);
    members.set(collection.id, list);
    for (const id of list) inChosen.add(id);
  }
  const quiet = new Set<string>();
  for (const id of options.quietCollections ?? []) for (const member of members.get(id) ?? []) quiet.add(member);
  for (const sticker of await lib.list()) {
    if (chosen && !inChosen.has(sticker.id)) continue;
    const stored = await lib.file(sticker.id);
    if (!stored) continue;
    const { id, name, hash, ext, tags, favorite, createdAt, usedAt, recipe } = sticker;
    const entry: ManifestSticker = { id, name, hash, ext, tags, favorite, createdAt, usedAt };
    const meta = cleanMeta(sticker);
    if (Object.keys(meta).length) entry.meta = meta;
    if (sticker.text) entry.text = sticker.text;
    if (options.journey !== false && !quiet.has(id) && sticker.journey?.length) entry.journey = sticker.journey;
    // Images are already compressed, so store them as they are.
    // Older stickers kept before stripping was always on are cleaned on the way out too.
    files[`files/${hash}.${ext}`] = [stripMetadata(stored.bytes, { mime: sticker.mime }), { level: 0 }];
    // An edit's original goes in too, or restoring it elsewhere would lose the ability to change the edit.
    const original = sticker.source && recipe && recipe.kind !== 'lottie' ? await lib.originalOf(id) : null;
    const info = original && inspectMedia(original.bytes);
    if (original && info && sticker.source && recipe) {
      files[`originals/${sticker.source}.${info.ext}`] = [stripMetadata(original.bytes, info), { level: 0 }];
      entry.source = { hash: sticker.source, ext: info.ext };
      entry.recipe = { ...recipe, mask: recipe.mask && { width: recipe.mask.width, height: recipe.mask.height, runs: toBase64(recipe.mask.runs) } };
    }
    manifest.stickers.push(entry);
  }
  for (const collection of shared) {
    manifest.collections.push({ name: collection.name, ...(collection.kind && { kind: collection.kind }), members: members.get(collection.id) ?? [] });
  }
  files[MANIFEST] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
}

export interface ArchiveOptions extends ImportOptions {
  maxTotalBytes?: number;
  /** Keep the trails stickers arrive with. On unless the person has journeys switched off. */
  journey?: boolean;
}

/** Restores a Sticker Kit backup, or imports the images from any other ZIP. */
export async function importArchive(lib: Library, zip: Uint8Array, options: ArchiveOptions = {}): Promise<ImportReport> {
  const top = unzip(zip, (name) => name === MANIFEST || name === BUNDLE_MANIFEST);
  const isBackup = MANIFEST in top;
  // A pack bundle is told from any other ZIP by a manifest.json of our own shape at the top.
  const bundle = !isBackup && BUNDLE_MANIFEST in top && looksLikeBundle(top[BUNDLE_MANIFEST]) ? parseBundleManifest(top[BUNDLE_MANIFEST]) : null;
  const limits = isBackup || bundle ? BACKUP_LIMITS : PLAIN_LIMITS;
  const maxBytes = options.maxTotalBytes ?? limits.bytes;

  const oversized: ImportReport['skipped'] = [];
  let count = 0;
  let total = 0;
  const entries = unzip(zip, (name, size) => {
    count += 1;
    if (count > limits.entries) throw new ArchiveTooLarge();
    if (isHidden(name)) return false;
    if (size > MAX_FILE_BYTES) {
      oversized.push({ name: baseName(name), reason: 'Larger than 25 MB' });
      return false;
    }
    total += size;
    if (total > maxBytes) throw new ArchiveTooLarge();
    return true;
  });

  const report = isBackup ? await restore(lib, entries, options.journey !== false) : bundle ? await importBundle(lib, entries, bundle) : await importImages(lib, entries, options);
  report.skipped.push(...oversized);
  return report;
}

class ArchiveTooLarge extends Error {
  constructor() {
    super('That ZIP is too large to import. Split it into smaller ones.');
  }
}

function unzip(zip: Uint8Array, keep: (name: string, size: number) => boolean): Unzipped {
  try {
    return unzipSync(zip, { filter: (file) => keep(file.name, file.originalSize) });
  } catch (error) {
    if (error instanceof ArchiveTooLarge) throw error;
    throw new Error('Couldn’t open that ZIP. It may be damaged or not a ZIP file.');
  }
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

const isHidden = (path: string) =>
  path.endsWith('/') || path.split('/').some((part) => part === '__MACOSX' || part.startsWith('.'));

async function importImages(lib: Library, entries: Unzipped, options: ImportOptions): Promise<ImportReport> {
  const files: IncomingFile[] = Object.entries(entries).map(([path, bytes]) => ({
    name: baseName(path),
    folder: path.split('/').at(-2),
    bytes,
  }));
  return lib.add(files, options);
}

function parseManifest(bytes: Uint8Array): Manifest {
  const damaged = new Error('This backup is damaged and can’t be restored.');
  let data: Partial<Manifest> & { version?: unknown };
  try {
    data = JSON.parse(strFromU8(bytes));
  } catch {
    throw damaged;
  }
  if (typeof data?.version === 'number' && data.version > 2) {
    throw new Error('This backup was made by a newer version of Sticker Kit. Update the app first.');
  }
  const text = (value: unknown): value is string => typeof value === 'string';
  const list = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);
  const valid =
    (data?.version === 1 || data?.version === 2) &&
    Array.isArray(data.stickers) &&
    data.stickers.every((s) => s && text(s.id) && text(s.name) && text(s.hash) && text(s.ext) && list(s.tags)) &&
    Array.isArray(data.collections) &&
    data.collections.every((c) => c && text(c.name) && list(c.members));
  if (!valid) throw damaged;
  return data as Manifest;
}

async function restore(lib: Library, entries: Unzipped, keepTrails: boolean): Promise<ImportReport> {
  const manifest = parseManifest(entries[MANIFEST]);
  const report: ImportReport = { added: [], existing: [], skipped: [] };
  const ids = new Map<string, string>();

  for (const saved of manifest.stickers) {
    const bytes = entries[`files/${saved.hash}.${saved.ext}`];
    if (!bytes) {
      report.skipped.push({ name: saved.name, reason: 'File is missing from the backup' });
      continue;
    }
    const result = await lib.add([{ name: `${saved.name}.${saved.ext}`, bytes }], { skipHome: true });
    report.skipped.push(...result.skipped.map((s) => ({ ...s, name: saved.name })));
    const [added] = result.added;
    const id = added ?? result.existing[0];
    if (!id) continue;
    ids.set(saved.id, id);
    (added ? report.added : report.existing).push(id);

    // An edited sticker comes back with its original and recipe, so it can still be changed.
    if (added && saved.source && saved.recipe) {
      const original = entries[`originals/${saved.source.hash}.${saved.source.ext}`];
      const { mask, ...rest } = saved.recipe;
      try {
        if (original) await lib.attachSource(id, original, { ...rest, ...(mask && { mask: { width: mask.width, height: mask.height, runs: fromBase64(mask.runs) } }) });
      } catch {
        // A damaged recipe only means this one is no longer editable; the sticker itself is fine.
      }
    }

    const local = (await lib.file(id))!.sticker;
    // The trail of a sticker that comes in joins the one already here. Each hop is checked; anything odd is dropped.
    const trail = keepTrails ? cleanJourney(saved.journey) : [];
    // Words the sticker was given come back with it; one already here keeps its own and gains only what it lacked.
    const meta = cleanMeta(saved.meta);
    const fill: Record<string, unknown> = {};
    for (const key of META_KEYS) if (meta[key] !== undefined && (added || local[key] === undefined)) fill[key] = meta[key];
    const journey = trail.length ? mergeJourney(local.journey, trail) : undefined;
    const text = cleanEmoticon(saved.text);
    await lib.db.stickers.update(id, {
      ...fill,
      ...(text && added && { text, animated: false }),
      ...(journey && journey.length !== (local.journey?.length ?? 0) && { journey }),
      tags: normalizeTags([...local.tags, ...saved.tags]),
      favorite: local.favorite || saved.favorite === true,
      usedAt: Math.max(local.usedAt, Number(saved.usedAt) || 0),
      ...(added ? { name: saved.name.trim() || local.name, createdAt: Number(saved.createdAt) || local.createdAt } : {}),
    });
  }

  for (const saved of manifest.collections) {
    if (!saved.name.trim()) continue;
    const collection = await lib.createCollection(saved.name, isCategory(saved.kind) ? saved.kind : undefined);
    const members = saved.members.flatMap((member) => ids.get(member) ?? []);
    await lib.addToCollection(collection.id, members);
    await lib.reorderCollection(collection.id, members);
  }
  await lib.ensureHomes([...report.added, ...report.existing]);
  return report;
}

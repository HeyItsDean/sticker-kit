import { StickerDb } from './db';
import { categoryOf, cleanEmoticon, HOME_NAME, LEGACY_GIF_HOME, type Category } from './category';
import { sha256Hex } from './hash';
import { inspectMedia, looksLikeVector, type MediaInfo } from './media';
import { cleanMeta, metaSearchText, META_KEYS, type StickerMeta } from './meta';
import { fold, matches, normalizeTags } from './search';
import { whyUnsafe } from './safety';
import { stripLottie, stripMetadata } from './strip';
import type {
  Collection,
  CollectionSummary,
  ImportOptions,
  ImportReport,
  IncomingFile,
  Membership,
  Query,
  Recipe,
  Sticker,
  Undo,
} from './types';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** The hash of the sound file a video edit added (kept so the edit can be opened again), or null. */
export function soundHashOf(recipe: Recipe | undefined): string | null {
  if (recipe?.kind !== 'video') return null;
  const sound = (recipe.edit as { sound?: { addedHash?: unknown } } | null)?.sound;
  return typeof sound?.addedHash === 'string' && /^[0-9a-f]{64}$/.test(sound.addedHash) ? sound.addedHash : null;
}
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

/** Collection members: those put in order by hand first, in that order, then the rest by when they were added. */
const byPlace = (a: Membership, b: Membership) =>
  (a.order ?? Infinity) - (b.order ?? Infinity) || a.addedAt - b.addedAt || a.stickerId.localeCompare(b.stickerId);

export type Thumbnailer = (bytes: Uint8Array, info: MediaInfo) => Promise<Uint8Array | null>;

export interface LibraryOptions {
  name?: string;
  makeThumbnail?: Thumbnailer;
  now?: () => number;
  /** Put anything that is in no collection into the default one for its kind. On unless told otherwise (tests of syncing turn it off). */
  autoHome?: boolean;
}

export class Library {
  readonly db: StickerDb;
  private readonly makeThumbnail?: Thumbnailer;
  private readonly now: () => number;
  private readonly autoHome: boolean;
  private lastAdded = 0;

  constructor(options: LibraryOptions = {}) {
    this.db = new StickerDb(options.name ?? 'sticker-kit');
    this.makeThumbnail = options.makeThumbnail;
    this.now = options.now ?? Date.now;
    this.autoHome = options.autoHome ?? true;
  }

  // Importing

  async add(files: IncomingFile[], options: ImportOptions = {}): Promise<ImportReport> {
    const report: ImportReport = { added: [], existing: [], skipped: [] };
    for (const file of files) {
      if (file.bytes.length > MAX_FILE_BYTES) {
        report.skipped.push({ name: file.name, reason: 'Larger than 25 MB' });
        continue;
      }
      const info = inspectMedia(file.bytes);
      if (!info) {
        report.skipped.push({ name: file.name, reason: 'Not a PNG, JPEG, GIF, WebP, MP4 or WebM file' });
        continue;
      }
      const unsafe = whyUnsafe(file.bytes, info);
      if (unsafe) {
        report.skipped.push({ name: file.name, reason: unsafe });
        continue;
      }
      // Camera, location, time and text details always come out, before anything is stored. The picture is not touched.
      const clean = { ...file, bytes: stripMetadata(file.bytes, info) };
      const { id, isNew } = await this.store(clean, info, options.tags ?? []);
      (isNew ? report.added : report.existing).push(id);
      if (options.collectionId) await this.addToCollection(options.collectionId, [id]);
      if (file.folder?.trim()) {
        const folder = await this.createCollection(file.folder);
        await this.addToCollection(folder.id, [id]);
      }
    }
    if (!options.skipHome) await this.ensureHomes([...report.added, ...report.existing]);
    return report;
  }

  /**
   * Adds an emoticon such as :-) . `picture` is a PNG of the text, drawn by the app, so it shows in grids and travels
   * like any sticker. Goes into `collectionId`, or the default emoticon collection. Returns the item's id.
   */
  async addEmoticon(rawText: string, picture: Uint8Array, collectionId?: string): Promise<string> {
    const text = cleanEmoticon(rawText);
    if (!text) throw new Error('Type an emoticon first');
    const home = collectionId ? undefined : await this.homeFor('emoticons');
    const report = await this.add([{ name: text, bytes: picture }], { collectionId: collectionId ?? home!.id, skipHome: true });
    const id = report.added[0] ?? report.existing[0];
    if (!id) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t add that emoticon');
    await this.db.stickers.update(id, { text, name: text, animated: false, updatedAt: this.now() });
    return id;
  }

  /** Redraws every emoticon from its stored text, keeping name, tags and collections. Returns how many changed. */
  async redrawEmoticons(draw: (text: string) => Promise<Uint8Array>): Promise<number> {
    const items = (await this.db.stickers.toArray()).filter((s) => s.text && s.deletedAt === null && !s.mergedInto);
    let changed = 0;
    for (const item of items) {
      try {
        const bytes = new Uint8Array(await draw(item.text!));
        const info = inspectMedia(bytes);
        if (!info) continue;
        const hash = await sha256Hex(bytes);
        if (hash === item.hash) continue;
        await this.db.transaction('rw', this.db.stickers, this.db.blobs, async () => {
          if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, bytes });
          await this.db.stickers.update(item.id, { ...info, hash, size: bytes.length, updatedAt: this.now() });
        });
        await this.ensureThumbnail(hash, bytes, info);
        changed++;
      } catch {
        // Leave that one as it was.
      }
    }
    return changed;
  }

  /** Draws again the grid pictures of photos (which may carry a turn flag). An earlier version squashed those. Returns how many changed. */
  async redrawPhotoThumbnails(): Promise<number> {
    const done = new Set<string>();
    let changed = 0;
    for (const item of await this.db.stickers.toArray()) {
      if (item.animated || done.has(item.hash) || !/^image\/(jpeg|webp)$/.test(item.mime)) continue;
      done.add(item.hash);
      try {
        if (!(await this.db.thumbs.get(item.hash))) continue;
        const bytes = (await this.db.blobs.get(item.hash))?.bytes;
        const info = bytes && inspectMedia(bytes);
        if (!bytes || !info) continue;
        await this.saveThumbnail(item.hash, bytes, info);
        changed++;
      } catch {
        // Leave that one as it was.
      }
    }
    return changed;
  }

  /** The default collection for a kind, made if it is not there yet. */
  async homeFor(kind: Category): Promise<Collection> {
    // The animations home used to be called "My GIFs": rename it rather than start a second one.
    if (kind === 'gifs') {
      const old = await this.findCollection(LEGACY_GIF_HOME);
      if (old && !(await this.findCollection(HOME_NAME.gifs))) {
        const renamed = { ...old, name: HOME_NAME.gifs, kind: 'gifs' as const };
        await this.db.collections.update(old.id, { name: renamed.name, kind: 'gifs', updatedAt: this.now() });
        return renamed;
      }
    }
    return this.createCollection(HOME_NAME[kind], kind);
  }

  /**
   * Makes sure every collection has a kind and every live item is in at least one live collection: anything that is
   * not goes into the default collection for its kind. Safe to call at any time. Returns where items were put, so a
   * caller can take it back.
   */
  async ensureHomes(only?: string[]): Promise<{ collectionId: string; ids: string[] }[]> {
    if (!this.autoHome) return [];
    const stickers = (await this.db.stickers.toArray()).filter((s) => s.deletedAt === null && !s.mergedInto);
    const live = await this.liveCollections();
    const members = (await this.db.memberships.toArray()).filter((m) => m.deletedAt === null);
    const liveIds = new Set(live.map((c) => c.id));
    const byId = new Map(stickers.map((s) => [s.id, s]));

    // Collections from before kinds existed: whatever most of their members are, or stickers when empty.
    for (const c of live.filter((c) => !c.kind)) {
      const tally = new Map<Category, number>();
      for (const m of members) {
        const item = m.collectionId === c.id ? byId.get(m.stickerId) : undefined;
        if (item) tally.set(categoryOf(item), (tally.get(categoryOf(item)) ?? 0) + 1);
      }
      const kind = ([...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'stickers') as Category;
      await this.db.collections.update(c.id, { kind, updatedAt: this.now() });
    }

    const homed = new Set(members.filter((m) => liveIds.has(m.collectionId)).map((m) => m.stickerId));
    const wanted = only && new Set(only);
    const orphans = stickers.filter((s) => !homed.has(s.id) && (!wanted || wanted.has(s.id)));
    const placed: { collectionId: string; ids: string[] }[] = [];
    for (const kind of ['stickers', 'gifs', 'emoticons', 'soundbites'] as const) {
      const ids = orphans.filter((s) => categoryOf(s) === kind).map((s) => s.id);
      if (!ids.length) continue;
      const home = await this.homeFor(kind);
      await this.addToCollection(home.id, ids);
      placed.push({ collectionId: home.id, ids });
    }
    return placed;
  }

  private async store(file: IncomingFile, info: MediaInfo, tags: string[]) {
    const hash = await sha256Hex(file.bytes);
    const bytes = new Uint8Array(file.bytes);
    const { stickers, blobs } = this.db;
    // The small picture for the grid is made before the sticker shows up, so the grid never has to show (or play) the full file.
    if (!(await this.db.thumbs.get(hash))) await this.saveThumbnail(hash, bytes, info);

    // One transaction, so two imports of the same file cannot both insert it.
    const result = await this.db.transaction('rw', stickers, blobs, async () => {
      // A sticker that sync folded into another is only a leftover marker, never the one to bring back.
      const matches = (await stickers.where('hash').equals(hash).toArray()).filter((s) => !s.mergedInto);
      const found = matches.find((s) => s.deletedAt === null) ?? matches[0];
      const now = this.now();
      if (found) {
        const revive = found.deletedAt !== null;
        const merged = normalizeTags([...found.tags, ...tags]);
        if (revive || merged.length !== found.tags.length) {
          await stickers.update(found.id, { deletedAt: null, tags: merged, updatedAt: now });
        }
        if (revive) await blobs.put({ hash, bytes });
        return { id: found.id, isNew: revive };
      }
      const sticker: Sticker = {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.[^.]*$/, '').trim() || 'Sticker',
        hash,
        ...info,
        size: bytes.length,
        tags: normalizeTags(tags),
        favorite: false,
        createdAt: now,
        updatedAt: now,
        usedAt: 0,
        deletedAt: null,
      };
      await blobs.put({ hash, bytes });
      await stickers.add(sticker);
      return { id: sticker.id, isNew: true };
    });

    return result;
  }

  /**
   * Stores a file that arrived from a paired device, but only if its bytes really are the picture named by `hash`.
   * Returns false for anything that does not check out.
   */
  async receiveFile(hash: string, bytes: Uint8Array): Promise<boolean> {
    if (bytes.length > MAX_FILE_BYTES) return false;
    const info = inspectMedia(bytes);
    // A sticker may also have a Lottie animation behind it. It is only kept, never drawn without being checked first.
    if (!info && looksLikeVector(bytes) && (await sha256Hex(bytes)) === hash) {
      if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, bytes: new Uint8Array(bytes) });
      return true;
    }
    if (!info || whyUnsafe(bytes, info) || (await sha256Hex(bytes)) !== hash) return false;
    const copy = new Uint8Array(bytes);
    if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, bytes: copy });
    await this.ensureThumbnail(hash, copy, info);
    return true;
  }

  private async saveThumbnail(hash: string, bytes: Uint8Array, info: MediaInfo) {
    try {
      const thumb = await this.makeThumbnail?.(bytes, info);
      if (thumb) await this.db.thumbs.put({ hash, bytes: thumb });
    } catch {
      // A missing thumbnail only means the grid shows the original file.
    }
  }

  // Reading

  async list({ view = { type: 'all' }, text = '' }: Query = {}): Promise<Sticker[]> {
    const live = (await this.db.stickers.toArray()).filter((s) => s.deletedAt === null);
    let result: Sticker[];
    if (view.type === 'collection') {
      const members = (await this.db.memberships.where('collectionId').equals(view.id).toArray())
        .filter((m) => m.deletedAt === null)
        .sort(byPlace);
      const byId = new Map(live.map((s) => [s.id, s]));
      result = members.flatMap((m) => byId.get(m.stickerId) ?? []);
    } else {
      result = live
        .filter((s) => {
          if (view.type === 'stickers' || view.type === 'gifs' || view.type === 'emoticons' || view.type === 'soundbites') return categoryOf(s) === view.type;
          if (view.type === 'recent') return s.usedAt > 0;
          return view.type === 'all' || s.favorite;
        })
        .sort(view.type === 'recent' ? (a, b) => b.usedAt - a.usedAt : (a, b) => b.createdAt - a.createdAt);
    }
    if (!text.trim()) return result;

    const names = new Map((await this.liveCollections()).map((c) => [c.id, c.name]));
    const collectionNames = new Map<string, string[]>();
    for (const m of await this.db.memberships.toArray()) {
      const name = names.get(m.collectionId);
      if (m.deletedAt !== null || !name) continue;
      collectionNames.set(m.stickerId, [...(collectionNames.get(m.stickerId) ?? []), name]);
    }
    // A moving sticker can be found by searching for "moving".
    return result.filter((s) => matches(text, [s.name, s.text ?? '', ...s.tags, ...metaSearchText(s), ...(s.animated ? ['moving', 'animated', 'gif'] : []), ...(s.hasAudio ? ['sound', 'audio', 'noise'] : []), ...(s.mime.startsWith('audio/') ? ['soundbite', 'clip', 'snippet'] : []), ...(collectionNames.get(s.id) ?? [])]));
  }

  async file(id: string): Promise<{ sticker: Sticker; bytes: Uint8Array } | null> {
    const sticker = await this.db.stickers.get(id);
    if (!sticker) return null;
    const blob = await this.db.blobs.get(sticker.hash);
    return blob ? { sticker, bytes: blob.bytes } : null;
  }

  async thumb(hash: string): Promise<Uint8Array | null> {
    return (await this.db.thumbs.get(hash))?.bytes ?? null;
  }

  async collections(): Promise<CollectionSummary[]> {
    const live = new Set(
      (await this.db.stickers.toArray()).filter((s) => s.deletedAt === null).map((s) => s.id),
    );
    const counts = new Map<string, number>();
    for (const m of await this.db.memberships.toArray()) {
      if (m.deletedAt === null && live.has(m.stickerId)) {
        counts.set(m.collectionId, (counts.get(m.collectionId) ?? 0) + 1);
      }
    }
    return (await this.liveCollections())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }));
  }

  /** Up to `limit` stickers from each collection, in the collection's order, to show on its cover. */
  async covers(limit = 4): Promise<Map<string, Sticker[]>> {
    const live = new Map((await this.db.stickers.toArray()).filter((s) => s.deletedAt === null).map((s) => [s.id, s]));
    const byCollection = new Map<string, Membership[]>();
    for (const m of await this.db.memberships.toArray()) {
      if (m.deletedAt === null && live.has(m.stickerId)) byCollection.set(m.collectionId, [...(byCollection.get(m.collectionId) ?? []), m]);
    }
    return new Map(
      [...byCollection].map(([id, members]) => [id, members.sort(byPlace).slice(0, limit).map((m) => live.get(m.stickerId)!)]),
    );
  }

  async collectionsOf(stickerId: string): Promise<string[]> {
    const live = new Set((await this.liveCollections()).map((c) => c.id));
    return (await this.db.memberships.where('stickerId').equals(stickerId).toArray())
      .filter((m) => m.deletedAt === null && live.has(m.collectionId))
      .map((m) => m.collectionId);
  }

  private async liveCollections(): Promise<Collection[]> {
    return (await this.db.collections.toArray()).filter((c) => c.deletedAt === null);
  }

  // Editing stickers

  async rename(id: string, name: string): Promise<void> {
    if (!name.trim()) return;
    await this.db.stickers.update(id, { name: name.trim(), updatedAt: this.now() });
  }

  async setTags(id: string, tags: string[]): Promise<void> {
    await this.db.stickers.update(id, { tags: normalizeTags(tags), updatedAt: this.now() });
  }

  /**
   * Describes many stickers at once. Tags are added to what each already has; every other field given replaces that
   * field on all of them, and a field left out stays. Returns how many stickers changed.
   */
  async describeMany(ids: string[], changes: { addTags?: string[] } & { [K in keyof StickerMeta]?: StickerMeta[K] | null | '' }): Promise<number> {
    const { addTags, ...meta } = changes;
    let changed = 0;
    for (const id of ids) {
      const found = await this.db.stickers.get(id);
      if (!found || found.deletedAt !== null) continue;
      if (addTags?.length) await this.setTags(id, [...found.tags, ...addTags]);
      if (Object.keys(meta).length) await this.setMeta(id, meta);
      changed++;
    }
    return changed;
  }

  /** Changes some of a sticker's metadata. A field given empty (or as undefined) is cleared; one left out stays. */
  async setMeta(id: string, changes: { [K in keyof StickerMeta]?: StickerMeta[K] | null | '' }): Promise<void> {
    const found = await this.db.stickers.get(id);
    if (!found) return;
    const next: Record<string, unknown> = {};
    for (const key of META_KEYS) {
      if (!(key in changes)) continue;
      const value = changes[key];
      const empty = value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);
      next[key] = empty ? undefined : cleanMeta({ [key]: value })[key];
    }
    await this.db.stickers.update(id, { ...next, updatedAt: this.now() } as Partial<Sticker>);
  }

  async setFavorite(ids: string[], favorite: boolean): Promise<void> {
    await this.patch(ids, { favorite });
  }

  async markUsed(id: string): Promise<void> {
    await this.patch([id], { usedAt: this.now() });
  }

  async remove(ids: string[]): Promise<Undo> {
    await this.patch(ids, { deletedAt: this.now() });
    return () => this.patch(ids, { deletedAt: null });
  }

  /**
   * Frees file data nothing needs any more: files of stickers deleted longer ago than `olderThanMs`, and files an
   * edit has replaced. A file is kept while any remaining sticker uses it, as its picture or as its original.
   */
  async purgeDeleted(olderThanMs = THIRTY_DAYS): Promise<void> {
    const cutoff = this.now() - olderThanMs;
    const { stickers, blobs, thumbs } = this.db;
    await this.db.transaction('rw', stickers, blobs, thumbs, async () => {
      const keep = new Set<string>();
      for (const s of await stickers.toArray()) {
        if (s.deletedAt !== null && s.deletedAt <= cutoff) continue;
        keep.add(s.hash);
        if (s.source) keep.add(s.source);
        const sound = soundHashOf(s.recipe);
        if (sound) keep.add(sound);
      }
      const unused = async (table: typeof blobs) => (await table.toCollection().primaryKeys()).filter((hash) => !keep.has(hash));
      await blobs.bulkDelete(await unused(blobs));
      await thumbs.bulkDelete(await unused(thumbs));
    });
  }

  /** Keeps a sound file added to a video, so the edit that used it can be opened again. Returns its hash. */
  async storeSound(bytes: Uint8Array): Promise<string> {
    if (bytes.length > MAX_FILE_BYTES) throw new Error('That sound file is too large');
    const hash = await sha256Hex(bytes);
    if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, bytes: new Uint8Array(bytes) });
    return hash;
  }

  /** A sound file kept by storeSound. */
  async soundOf(hash: string): Promise<Uint8Array | null> {
    return (await this.db.blobs.get(hash))?.bytes ?? null;
  }

  private async patch(ids: string[], changes: Partial<Sticker>): Promise<void> {
    const updatedAt = this.now();
    await this.db.transaction('rw', this.db.stickers, async () => {
      for (const id of ids) await this.db.stickers.update(id, { ...changes, updatedAt });
    });
  }

  // Edits. The original is kept, so an edit can always be opened and changed, or undone.

  /** The sticker's untouched original: its own file, or the file it was edited from. */
  /** The untouched picture behind a sticker, and whether that picture moves (the sticker itself may not). */
  async originalOf(id: string): Promise<{ sticker: Sticker; bytes: Uint8Array; animated: boolean } | null> {
    const sticker = await this.db.stickers.get(id);
    if (!sticker) return null;
    // A Lottie animation kept behind a sticker is not a picture to edit from: the sticker's own file is the original here.
    const blob = await this.db.blobs.get(sticker.recipe?.kind === 'lottie' ? sticker.hash : (sticker.source ?? sticker.hash));
    if (!blob) return null;
    return { sticker, bytes: blob.bytes, animated: inspectMedia(blob.bytes)?.animated ?? sticker.animated };
  }

  /** Makes this sticker the edited picture `bytes`, keeping its name, tags and collections. Returns a way back. */
  async applyEdit(id: string, edited: { bytes: Uint8Array; recipe: Recipe }): Promise<Undo> {
    const before = await this.db.stickers.get(id);
    if (!before) throw new Error('This sticker is no longer in your library.');
    const info = inspectMedia(edited.bytes);
    if (!info) throw new Error('The edited picture could not be read');
    const bytes = new Uint8Array(edited.bytes);
    const hash = await sha256Hex(bytes);
    // Editing a sticker drawn from a Lottie animation starts from the picture it shows; the link to the animation ends here.
    const source = before.recipe?.kind === 'lottie' ? before.hash : (before.source ?? before.hash);
    await this.db.transaction('rw', this.db.stickers, this.db.blobs, async () => {
      if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, bytes });
      await this.db.stickers.update(id, { ...info, hash, size: bytes.length, source, recipe: edited.recipe, updatedAt: this.now() });
    });
    await this.ensureThumbnail(hash, bytes, info);
    return () => this.setState(id, before);
  }

  /** Puts the original back as the sticker's picture and forgets the edit. Null if it was never edited. */
  async revert(id: string): Promise<Undo | null> {
    const before = await this.db.stickers.get(id);
    if (!before?.source || before.recipe?.kind === 'lottie') return null;
    const original = await this.db.blobs.get(before.source);
    const info = original && inspectMedia(original.bytes);
    if (!original || !info) throw new Error('The original is no longer available.');
    await this.db.stickers.update(id, {
      ...info,
      hash: before.source,
      size: original.bytes.length,
      source: undefined,
      recipe: undefined,
      updatedAt: this.now(),
    });
    await this.ensureThumbnail(before.source, original.bytes, info);
    return () => this.setState(id, before);
  }

  /** For a sticker whose edited picture already exists: stores the original and the recipe behind it. */
  async attachSource(id: string, original: Uint8Array, recipe: Recipe): Promise<void> {
    const sticker = await this.db.stickers.get(id);
    const info = inspectMedia(original);
    if (!sticker || !info) return;
    const bytes = new Uint8Array(stripMetadata(original, info));
    const hash = await sha256Hex(bytes);
    if (hash === sticker.hash) return;
    await this.db.transaction('rw', this.db.stickers, this.db.blobs, async () => {
      if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, bytes });
      await this.db.stickers.update(id, { source: hash, recipe, updatedAt: this.now() });
    });
  }

  /**
   * Keeps the Lottie animation a sticker was drawn from, behind it. The sticker itself stays an ordinary moving picture
   * (so every screen, share and sync works), and the animation lets Telegram get a vector .tgs from it later.
   */
  async attachVector(id: string, animation: Uint8Array): Promise<boolean> {
    const sticker = await this.db.stickers.get(id);
    if (!sticker || !looksLikeVector(animation) || animation.length > MAX_FILE_BYTES) return false;
    const bytes = new Uint8Array(stripLottie(animation));
    const hash = await sha256Hex(bytes);
    await this.db.transaction('rw', this.db.stickers, this.db.blobs, async () => {
      if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, bytes });
      await this.db.stickers.update(id, { source: hash, recipe: { kind: 'lottie', edit: {} }, updatedAt: this.now() });
    });
    return true;
  }

  /** The Lottie animation behind a sticker, or null when it was never made from one (or the file isn't here). */
  async vectorOf(id: string): Promise<Uint8Array | null> {
    const sticker = await this.db.stickers.get(id);
    if (sticker?.recipe?.kind !== 'lottie' || !sticker.source) return null;
    const blob = await this.db.blobs.get(sticker.source);
    return blob && !inspectMedia(blob.bytes) ? blob.bytes : null;
  }

  /** Brings back what an edit changed. Only the picture's own fields, so later renames and tags stay. */
  private async setState(id: string, state: Sticker): Promise<void> {
    const { hash, mime, ext, width, height, size, animated, hasAudio, durationMs, source, recipe } = state;
    await this.db.stickers.update(id, { hash, mime, ext, width, height, size, animated, hasAudio, durationMs, source, recipe, updatedAt: this.now() });
  }

  private async ensureThumbnail(hash: string, bytes: Uint8Array, info: MediaInfo) {
    if (!(await this.db.thumbs.get(hash))) await this.saveThumbnail(hash, bytes, info);
  }

  // Collections

  /** Returns the collection with this name, creating it if there is none. */
  async createCollection(name: string, kind?: Category): Promise<Collection> {
    const clean = name.trim();
    if (!clean) throw new Error('Give the collection a name');
    return this.db.transaction('rw', this.db.collections, async () => {
      const found = await this.findCollection(clean);
      if (found) {
        if (kind && !found.kind) {
          await this.db.collections.update(found.id, { kind, updatedAt: this.now() });
          return { ...found, kind };
        }
        return found;
      }
      const now = this.now();
      const collection: Collection = { id: crypto.randomUUID(), name: clean, ...(kind && { kind }), createdAt: now, updatedAt: now, deletedAt: null };
      await this.db.collections.add(collection);
      return collection;
    });
  }

  private async findCollection(name: string): Promise<Collection | undefined> {
    return (await this.liveCollections()).find((c) => fold(c.name) === fold(name));
  }

  async renameCollection(id: string, name: string): Promise<void> {
    const clean = name.trim();
    if (!clean) throw new Error('Give the collection a name');
    await this.db.transaction('rw', this.db.collections, async () => {
      const found = await this.findCollection(clean);
      if (found && found.id !== id) throw new Error(`A collection called “${found.name}” already exists`);
      await this.db.collections.update(id, { name: clean, updatedAt: this.now() });
    });
  }

  async removeCollection(id: string): Promise<Undo> {
    const set = async (deletedAt: number | null) => {
      await this.db.collections.update(id, { deletedAt, updatedAt: this.now() });
    };
    await set(this.now());
    // Nothing lives outside a collection: what was only in this one moves to the default collection for its kind.
    const placed = await this.ensureHomes();
    return async () => {
      await set(null);
      for (const { collectionId, ids } of placed) await this.unlink(collectionId, ids);
    };
  }

  /** Returns the ids that were not already members. */
  async addToCollection(collectionId: string, stickerIds: string[]): Promise<string[]> {
    const { memberships } = this.db;
    return this.db.transaction('rw', memberships, async () => {
      const added: string[] = [];
      for (const stickerId of stickerIds) {
        const found = await memberships.get([collectionId, stickerId]);
        if (found && found.deletedAt === null) continue;
        // Strictly later each time, so stickers added together keep the order they were given in.
        const now = (this.lastAdded = Math.max(this.now(), this.lastAdded + 1));
        await memberships.put({ collectionId, stickerId, addedAt: now, updatedAt: now, deletedAt: null });
        added.push(stickerId);
      }
      return added;
    });
  }

  /** Takes items out of a collection. Anything that would be left in none goes to the default collection for its kind. */
  async removeFromCollection(collectionId: string, stickerIds: string[]): Promise<Undo> {
    const undo = await this.unlink(collectionId, stickerIds);
    const placed = await this.ensureHomes(stickerIds);
    return async () => {
      await undo();
      for (const { collectionId: home, ids } of placed) await this.unlink(home, ids);
    };
  }

  private async unlink(collectionId: string, stickerIds: string[]): Promise<Undo> {
    const { memberships } = this.db;
    const removed = await this.db.transaction('rw', memberships, async () => {
      const rows: Membership[] = [];
      for (const stickerId of stickerIds) {
        const row = await memberships.get([collectionId, stickerId]);
        if (!row || row.deletedAt !== null) continue;
        rows.push(row);
        const now = this.now();
        await memberships.put({ ...row, deletedAt: now, updatedAt: now });
      }
      return rows;
    });
    return async () => {
      await memberships.bulkPut(removed.map((row) => ({ ...row, updatedAt: this.now() })));
    };
  }

  /** Puts the collection's stickers in this order. Members left out of the list follow, in the order they were added. */
  async reorderCollection(collectionId: string, orderedIds: string[]): Promise<Undo> {
    const { memberships } = this.db;
    const before = await this.db.transaction('rw', memberships, async () => {
      const previous = new Map<string, Membership>();
      for (const [index, stickerId] of orderedIds.entries()) {
        const row = await memberships.get([collectionId, stickerId]);
        if (!row || row.deletedAt !== null) continue;
        previous.set(stickerId, row);
        if (row.order !== index) await memberships.put({ ...row, order: index, updatedAt: this.now() });
      }
      return previous;
    });
    return async () => {
      await memberships.bulkPut([...before.values()].map((row) => ({ ...row, updatedAt: this.now() })));
    };
  }

  /** Moves everything from the source collections into the target. */
  async mergeCollections(targetId: string, sourceIds: string[]): Promise<Undo> {
    const sources = sourceIds.filter((id) => id !== targetId);
    const added: string[] = [];
    for (const sourceId of sources) {
      const members = (await this.db.memberships.where('collectionId').equals(sourceId).toArray())
        .filter((m) => m.deletedAt === null)
        .sort(byPlace);
      added.push(...(await this.addToCollection(targetId, members.map((m) => m.stickerId))));
    }
    const undos = await Promise.all(sources.map((id) => this.removeCollection(id)));
    return async () => {
      await this.removeFromCollection(targetId, added);
      for (const undo of undos) await undo();
    };
  }
}

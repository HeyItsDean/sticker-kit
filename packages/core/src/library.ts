import { StickerDb } from './db';
import { sha256Hex } from './hash';
import { inspectMedia, type MediaInfo } from './media';
import { fold, matches, normalizeTags } from './search';
import type {
  Collection,
  CollectionSummary,
  ImportOptions,
  ImportReport,
  IncomingFile,
  Membership,
  Query,
  Sticker,
  Undo,
} from './types';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const RECENT_LIMIT = 60;
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

export type Thumbnailer = (bytes: Uint8Array, info: MediaInfo) => Promise<Uint8Array | null>;

export interface LibraryOptions {
  name?: string;
  makeThumbnail?: Thumbnailer;
  now?: () => number;
}

export class Library {
  readonly db: StickerDb;
  private readonly makeThumbnail?: Thumbnailer;
  private readonly now: () => number;

  constructor(options: LibraryOptions = {}) {
    this.db = new StickerDb(options.name ?? 'sticker-kit');
    this.makeThumbnail = options.makeThumbnail;
    this.now = options.now ?? Date.now;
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
        report.skipped.push({ name: file.name, reason: 'Not a PNG, JPEG, GIF or WebP image' });
        continue;
      }
      const { id, isNew } = await this.store(file, info, options.tags ?? []);
      (isNew ? report.added : report.existing).push(id);
      if (options.collectionId) await this.addToCollection(options.collectionId, [id]);
      if (file.folder?.trim()) {
        const folder = await this.createCollection(file.folder);
        await this.addToCollection(folder.id, [id]);
      }
    }
    return report;
  }

  private async store(file: IncomingFile, info: MediaInfo, tags: string[]) {
    const hash = await sha256Hex(file.bytes);
    const bytes = new Uint8Array(file.bytes);
    const { stickers, blobs } = this.db;

    // One transaction, so two imports of the same file cannot both insert it.
    const result = await this.db.transaction('rw', stickers, blobs, async () => {
      const found = await stickers.where('hash').equals(hash).first();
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

    if (result.isNew) await this.saveThumbnail(hash, bytes, info);
    return result;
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
        .sort((a, b) => a.addedAt - b.addedAt);
      const byId = new Map(live.map((s) => [s.id, s]));
      result = members.flatMap((m) => byId.get(m.stickerId) ?? []);
    } else if (view.type === 'recent') {
      result = live
        .filter((s) => s.usedAt > 0)
        .sort((a, b) => b.usedAt - a.usedAt)
        .slice(0, RECENT_LIMIT);
    } else {
      result = live
        .filter((s) => view.type === 'all' || s.favorite)
        .sort((a, b) => b.createdAt - a.createdAt);
    }
    if (!text.trim()) return result;

    const names = new Map((await this.liveCollections()).map((c) => [c.id, c.name]));
    const collectionNames = new Map<string, string[]>();
    for (const m of await this.db.memberships.toArray()) {
      const name = names.get(m.collectionId);
      if (m.deletedAt !== null || !name) continue;
      collectionNames.set(m.stickerId, [...(collectionNames.get(m.stickerId) ?? []), name]);
    }
    return result.filter((s) => matches(text, [s.name, ...s.tags, ...(collectionNames.get(s.id) ?? [])]));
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

  /** Frees the file data of stickers deleted longer ago than `olderThanMs`. */
  async purgeDeleted(olderThanMs = THIRTY_DAYS): Promise<void> {
    const cutoff = this.now() - olderThanMs;
    const { stickers, blobs, thumbs } = this.db;
    await this.db.transaction('rw', stickers, blobs, thumbs, async () => {
      const old = (await stickers.toArray()).filter((s) => s.deletedAt !== null && s.deletedAt <= cutoff);
      const hashes = old.map((s) => s.hash);
      await blobs.bulkDelete(hashes);
      await thumbs.bulkDelete(hashes);
    });
  }

  private async patch(ids: string[], changes: Partial<Sticker>): Promise<void> {
    const updatedAt = this.now();
    await this.db.transaction('rw', this.db.stickers, async () => {
      for (const id of ids) await this.db.stickers.update(id, { ...changes, updatedAt });
    });
  }

  // Collections

  /** Returns the collection with this name, creating it if there is none. */
  async createCollection(name: string): Promise<Collection> {
    const clean = name.trim();
    if (!clean) throw new Error('Give the collection a name');
    return this.db.transaction('rw', this.db.collections, async () => {
      const found = await this.findCollection(clean);
      if (found) return found;
      const now = this.now();
      const collection = { id: crypto.randomUUID(), name: clean, createdAt: now, updatedAt: now, deletedAt: null };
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
    return () => set(null);
  }

  /** Returns the ids that were not already members. */
  async addToCollection(collectionId: string, stickerIds: string[]): Promise<string[]> {
    const { memberships } = this.db;
    return this.db.transaction('rw', memberships, async () => {
      const added: string[] = [];
      for (const stickerId of stickerIds) {
        const found = await memberships.get([collectionId, stickerId]);
        if (found && found.deletedAt === null) continue;
        const now = this.now();
        await memberships.put({ collectionId, stickerId, addedAt: now, updatedAt: now, deletedAt: null });
        added.push(stickerId);
      }
      return added;
    });
  }

  async removeFromCollection(collectionId: string, stickerIds: string[]): Promise<Undo> {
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

  /** Moves everything from the source collections into the target. */
  async mergeCollections(targetId: string, sourceIds: string[]): Promise<Undo> {
    const sources = sourceIds.filter((id) => id !== targetId);
    const added: string[] = [];
    for (const sourceId of sources) {
      const members = (await this.db.memberships.where('collectionId').equals(sourceId).toArray())
        .filter((m) => m.deletedAt === null)
        .sort((a, b) => a.addedAt - b.addedAt);
      added.push(...(await this.addToCollection(targetId, members.map((m) => m.stickerId))));
    }
    const undos = await Promise.all(sources.map((id) => this.removeCollection(id)));
    return async () => {
      await this.removeFromCollection(targetId, added);
      for (const undo of undos) await undo();
    };
  }
}

import { MAX_FILE_BYTES, soundHashOf, type Library } from './library';
import { fromBase64, toBase64 } from './mask-codec';
import { cleanJourney, mergeJourney } from './journey';
import { cleanMeta, META_KEYS } from './meta';
import { fold, normalizeTags } from './search';
import type { Collection, Membership, Recipe, Sticker } from './types';

// Syncing two libraries, with no idea of how the two devices are connected. Each side says what it has and when each
// thing last changed; the newer edit wins; then the files the other side is missing follow. Deleted things stay in
// the database as records with `deletedAt` set, so a delete travels like any other edit.

/** One thing in a library and when it last changed. */
export interface Stamp {
  key: string;
  at: number;
}

export interface Summary {
  stickers: Stamp[];
  collections: Stamp[];
  memberships: Stamp[];
}

/** A sticker as it travels: a cutout's run data becomes text, so the whole record is plain JSON. */
export type WireSticker = Omit<Sticker, 'recipe'> & {
  recipe?: Omit<Recipe, 'mask'> & { mask?: { width: number; height: number; runs: string } };
};

export interface Records {
  stickers: WireSticker[];
  collections: Collection[];
  memberships: Membership[];
}

export type Message =
  | { type: 'hello'; protocol: number; now: number }
  | { type: 'summary'; summary: Summary }
  | { type: 'records'; records: Records }
  | { type: 'want'; hashes: string[] }
  /** Sent before the files: how many are coming and how many bytes, so the other side can show speed and time left. */
  | { type: 'plan'; files: number; size: number }
  | { type: 'file'; hash: string; bytes: Uint8Array }
  | { type: 'done' }
  // One-time send of whole collections (see share.ts).
  | { type: 'offer'; names: string[]; size: number }
  | { type: 'reply'; accept: boolean }
  | { type: 'bundle'; bytes: Uint8Array };

/** Any way of getting messages to the other device, in order. `receive` rejects when the connection is gone. */
export interface Transport {
  send(message: Message): Promise<void>;
  receive(): Promise<Message>;
}

export interface SyncReport {
  /** Records written because the other device had a newer version, or one this device lacked. */
  stickers: number;
  collections: number;
  memberships: number;
  /** Things that were the same on both devices under different ids, folded into one. */
  merged: number;
  filesReceived: number;
  filesSent: number;
  /** Pictures that were asked for but did not arrive intact. Another sync fetches them. */
  filesFailed: number;
  /** Ids of stickers this device had never seen, so the app can show them off. Not changes to ones it had. */
  added: string[];
  /** Ids of stickers this device already had, under another id, that were folded into one. Same picture, so no copy. */
  existing: string[];
}

export const PROTOCOL = 2;

/** How many files are handed to the transport before the first is confirmed sent. */
export const FILE_WINDOW = 4;

/** What a sync is busy with right now, for showing the person. `done` and `total` are set when counting things. */
export interface SyncProgress {
  phase: 'hello' | 'comparing' | 'records' | 'merging' | 'files-in' | 'files-out' | 'finishing';
  /** One plain sentence about this step, also fit for a log. */
  text: string;
  done?: number;
  total?: number;
  /** Bytes of pictures moved so far and expected in all, both directions together. Only while pictures move. */
  bytesDone?: number;
  bytesTotal?: number;
}

const membershipKey = (m: { collectionId: string; stickerId: string }) => `${m.collectionId}|${m.stickerId}`;
const HASH = /^[0-9a-f]{64}$/;

export async function buildSummary(lib: Library): Promise<Summary> {
  const { stickers, collections, memberships } = lib.db;
  return {
    stickers: (await stickers.toArray()).map((s) => ({ key: s.id, at: s.updatedAt })),
    collections: (await collections.toArray()).map((c) => ({ key: c.id, at: c.updatedAt })),
    memberships: (await memberships.toArray()).map((m) => ({ key: membershipKey(m), at: m.updatedAt })),
  };
}

/**
 * Keys this side should send: those the other side lacks, or has an older version of. `skew` is how far the other
 * device's clock is ahead of ours, so its times are brought onto ours before comparing. Ties send nothing.
 */
export function wantedFrom(mine: Stamp[], theirs: Stamp[], skew = 0): string[] {
  const other = new Map(theirs.map((t) => [t.key, t.at - skew]));
  return mine.filter((m) => !other.has(m.key) || m.at > other.get(m.key)!).map((m) => m.key);
}

export async function exportRecords(lib: Library, keys: { stickers: string[]; collections: string[]; memberships: string[] }): Promise<Records> {
  const { stickers, collections, memberships } = lib.db;
  const wanted = new Set(keys.memberships);
  return {
    stickers: (await stickers.bulkGet(keys.stickers)).flatMap((s) => (s ? [toWire(s)] : [])),
    collections: (await collections.bulkGet(keys.collections)).flatMap((c) => (c ? [c] : [])),
    memberships: (await memberships.toArray()).filter((m) => wanted.has(membershipKey(m))),
  };
}

/**
 * Writes the incoming records that are newer than ours (or new to us), leaving `updatedAt` as the other side had it.
 *
 * Two devices that each added the same picture, or each made a collection with the same name, have different ids for
 * it. Those are folded into one: the smaller id carries on, the other becomes a deleted marker pointing at it
 * (`mergedInto`). Both devices work this out from the same two records, so they end up identical without talking
 * about it, and a later sync finds nothing left to do.
 */
export async function applyRecords(lib: Library, records: Records, skew = 0): Promise<Pick<SyncReport, 'stickers' | 'collections' | 'memberships' | 'merged' | 'added' | 'existing'>> {
  const { stickers, collections, memberships } = lib.db;
  const report: Pick<SyncReport, 'stickers' | 'collections' | 'memberships' | 'merged' | 'added' | 'existing'> = { stickers: 0, collections: 0, memberships: 0, merged: 0, added: [], existing: [] };
  const shift = <T extends { updatedAt: number; deletedAt: number | null }>(r: T): T => ({
    ...r,
    updatedAt: r.updatedAt - skew,
    deletedAt: r.deletedAt === null ? null : r.deletedAt - skew,
  });

  const chase = async (table: typeof stickers | typeof collections, id: string) => {
    for (let i = 0; i < 20; i++) {
      const found = await table.get(id);
      if (!found?.mergedInto) break;
      id = found.mergedInto;
    }
    return id;
  };

  // Moves a folded-away item's collection memberships onto the one that carries on.
  const migrate = async (by: 'stickerId' | 'collectionId', loser: string, survivor: string) => {
    for (const row of await memberships.where(by).equals(loser).toArray()) {
      await memberships.delete([row.collectionId, row.stickerId]);
      if (row.deletedAt === null) await putMembership(memberships, { ...row, [by]: survivor });
    }
  };

  const fold2 = async <T extends Sticker | Collection>(table: typeof stickers | typeof collections, a: T, b: T, survivorId?: string, by?: 'stickerId' | 'collectionId') => {
    const { survivor, loser } = mergePair(a, b, survivorId);
    await (table as typeof stickers).bulkPut([survivor as Sticker, loser as Sticker]);
    await migrate(by!, loser.id, survivor.id);
    report.merged++;
  };

  await lib.db.transaction('rw', stickers, collections, memberships, async () => {
    for (const raw of records.collections) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') continue;
      if (raw.mergedInto !== undefined && typeof raw.mergedInto !== 'string') continue;
      const incoming = shift(raw as Collection);
      const local = await collections.get(incoming.id);
      if (incoming.mergedInto) {
        if (!local || local.updatedAt < incoming.updatedAt) {
          await collections.put(incoming);
          await migrate('collectionId', incoming.id, incoming.mergedInto);
          report.collections++;
        }
      } else if (local?.mergedInto) {
        const survivor = await collections.get(local.mergedInto);
        if (incoming.updatedAt <= local.updatedAt) continue;
        if (survivor) await fold2(collections, survivor, incoming, survivor.id, 'collectionId');
        else await collections.put(incoming);
      } else if (local) {
        if (local.updatedAt >= incoming.updatedAt) continue;
        await collections.put(incoming);
        report.collections++;
      } else {
        const key = collectionKey(incoming.name);
        const twin = incoming.deletedAt === null
          ? (await collections.toArray()).filter((c) => c.deletedAt === null && !c.mergedInto && collectionKey(c.name) === key).sort(byId)[0]
          : undefined;
        if (twin) await fold2(collections, twin, incoming, undefined, 'collectionId');
        else {
          await collections.put(incoming);
          report.collections++;
        }
      }
    }

    for (const wire of records.stickers) {
      const incoming = parseSticker(wire);
      if (!incoming) continue;
      const sticker = shift(incoming);
      const local = await stickers.get(sticker.id);
      if (sticker.mergedInto) {
        if (!local || local.updatedAt < sticker.updatedAt) {
          await stickers.put(sticker);
          await migrate('stickerId', sticker.id, sticker.mergedInto);
          report.stickers++;
        }
      } else if (local?.mergedInto) {
        // A device that has not heard about the merge changed it: that change belongs to the one that carries on.
        if (sticker.updatedAt <= local.updatedAt) continue;
        const survivor = await stickers.get(local.mergedInto);
        if (survivor) await fold2(stickers, survivor, sticker, survivor.id, 'stickerId');
        else await stickers.put(sticker);
      } else if (local) {
        if (local.updatedAt >= sticker.updatedAt) continue;
        await stickers.put(sticker);
        report.stickers++;
      } else {
        const twin = (await stickers.where('hash').equals(sticker.hash).toArray())
          .filter((s) => !s.mergedInto && (s.source ?? '') === (sticker.source ?? ''))
          .sort(byId)[0];
        if (twin) {
          await fold2(stickers, twin, sticker, undefined, 'stickerId');
          if (sticker.deletedAt === null) report.existing.push(twin.id);
        }
        else {
          await stickers.put(sticker);
          report.stickers++;
          if (sticker.deletedAt === null) report.added.push(sticker.id);
        }
      }
    }

    for (const raw of records.memberships) {
      if (!isRecord(raw) || typeof raw.collectionId !== 'string' || typeof raw.stickerId !== 'string') continue;
      const membership = shift(raw as Membership);
      const collectionId = await chase(collections, membership.collectionId);
      const stickerId = await chase(stickers, membership.stickerId);
      const moved = collectionId !== membership.collectionId || stickerId !== membership.stickerId;
      // Removals of a folded-away item's memberships mean nothing: they were moved, not removed.
      if (moved && membership.deletedAt !== null) continue;
      if (await putMembership(memberships, { ...membership, collectionId, stickerId })) report.memberships++;
    }
  });
  return report;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const collectionKey = (name: string) => fold(name.trim().replace(/\s+/g, ' '));

/**
 * The same thing known under two ids becomes one live record and one deleted marker. The result depends only on the
 * two records, never on which device works it out: newer edit as the base, tags joined, earliest creation, latest use.
 */
function mergePair<T extends Sticker | Collection>(a: T, b: T, survivorId = a.id < b.id ? a.id : b.id): { survivor: T; loser: T } {
  const [first, second] = a.id === survivorId ? [a, b] : [b, a];
  const newer = first.updatedAt >= second.updatedAt ? first : second;
  const at = Math.max(a.updatedAt, b.updatedAt);
  const survivor: T = { ...newer, id: survivorId, createdAt: Math.min(a.createdAt, b.createdAt), updatedAt: at, mergedInto: undefined } as T;
  if ('tags' in survivor) {
    const s = survivor as Sticker;
    s.tags = normalizeTags([...(first as Sticker).tags, ...(second as Sticker).tags]).sort();
    s.usedAt = Math.max((a as Sticker).usedAt, (b as Sticker).usedAt);
    // A favourite on either side stays a favourite.
    if (!s.favorite && ((a as Sticker).favorite || (b as Sticker).favorite)) {
      s.favorite = true;
      s.updatedAt = Math.max(s.updatedAt, at + 1);
    }
    // What the newer record says wins; what it leaves empty is filled from the other, so nothing said is lost.
    const other = (newer === first ? second : first) as Sticker;
    let filled = false;
    for (const key of META_KEYS) {
      if (s[key] === undefined && other[key] !== undefined) {
        (s as any)[key] = other[key];
        filled = true;
      }
    }
    if (filled) s.updatedAt = Math.max(s.updatedAt, at + 1);
    // Trails are joined hop by hop, so neither device's journey is lost.
    const joined = mergeJourney((first as Sticker).journey, (second as Sticker).journey);
    if (joined.length) {
      if (joined.length !== (newer as Sticker).journey?.length) s.updatedAt = Math.max(s.updatedAt, at + 1);
      s.journey = joined;
    }
    // Joined tags are a change of their own. Without a later time, a device that already holds a record with the
    // same time would see nothing new and never receive them.
    if (s.tags.join('\n') !== [...(newer as Sticker).tags].sort().join('\n')) s.updatedAt = at + 1;
  }
  const loser: T = { ...second, updatedAt: at, deletedAt: at, mergedInto: survivorId } as T;
  return { survivor, loser };
}

/**
 * Adds a collection membership, or combines it with the one already there: the later change decides whether the
 * sticker is in the collection, the earliest add date and the lowest place are kept. Returns whether anything changed.
 */
async function putMembership(table: Library['db']['memberships'], next: Membership): Promise<boolean> {
  const found = await table.get([next.collectionId, next.stickerId]);
  if (!found) {
    await table.put(next);
    return true;
  }
  if (found.updatedAt > next.updatedAt) return false;
  const live = found.updatedAt === next.updatedAt ? found.deletedAt === null || next.deletedAt === null : next.deletedAt === null;
  const orders = [found.order, next.order].filter((n): n is number => n !== undefined);
  const combined: Membership = {
    collectionId: next.collectionId,
    stickerId: next.stickerId,
    addedAt: Math.min(found.addedAt, next.addedAt),
    updatedAt: next.updatedAt,
    deletedAt: live ? null : (next.deletedAt ?? found.deletedAt),
    ...(orders.length ? { order: Math.min(...orders) } : {}),
  };
  if (JSON.stringify(combined) === JSON.stringify(found)) return false;
  await table.put(combined);
  return true;
}

/** Hashes of the pictures (and originals, for edits) that live stickers need and this device has no file for. */
export async function missingHashes(lib: Library): Promise<string[]> {
  const have = new Set(await lib.db.blobs.toCollection().primaryKeys());
  const need = new Set<string>();
  for (const s of await lib.db.stickers.toArray()) {
    if (s.deletedAt !== null) continue;
    for (const hash of [s.hash, s.source, soundHashOf(s.recipe)]) if (hash && !have.has(hash)) need.add(hash);
  }
  return [...need];
}

/**
 * Brings this library and the one on the other end of `transport` to the same state. Both devices run it at the
 * same time. Safe to run again after an interruption: it only ever moves what is still different.
 */
export async function runSync(lib: Library, transport: Transport, now: () => number = Date.now, onProgress: (progress: SyncProgress) => void = () => undefined): Promise<SyncReport> {
  const report: SyncReport = { stickers: 0, collections: 0, memberships: 0, merged: 0, filesReceived: 0, filesSent: 0, filesFailed: 0, added: [], existing: [] };
  const expect = async <T extends Message['type']>(type: T): Promise<Extract<Message, { type: T }>> => {
    const message = await transport.receive();
    if (message.type !== type) throw new Error(`Sync out of step: expected ${type}, got ${message.type}`);
    return message as Extract<Message, { type: T }>;
  };

  onProgress({ phase: 'hello', text: 'Saying hello to the other device' });
  await transport.send({ type: 'hello', protocol: PROTOCOL, now: now() });
  const hello = await expect('hello');
  if (hello.protocol !== PROTOCOL) throw new Error('The other device uses a different sync version');
  // Clocks within a few seconds are taken as equal. The gap measured here includes the time the message took, and a
  // changing guess would make the same record look newer again on every sync. A bigger gap is kept, to the second.
  const gap = hello.now - now();
  const skew = Math.abs(gap) < 5000 ? 0 : Math.round(gap / 1000) * 1000;

  const count = (x: Summary) => `${x.stickers.length} stickers, ${x.collections.length} collections`;
  const mine = await buildSummary(lib);
  onProgress({ phase: 'comparing', text: `Comparing libraries (this device: ${count(mine)})` });
  await transport.send({ type: 'summary', summary: mine });
  const theirs = (await expect('summary')).summary;
  onProgress({ phase: 'comparing', text: `Other device has ${count(theirs)}` });

  const send = {
    stickers: wantedFrom(mine.stickers, theirs.stickers, skew),
    collections: wantedFrom(mine.collections, theirs.collections, skew),
    memberships: wantedFrom(mine.memberships, theirs.memberships, skew),
  };
  const outgoing = await exportRecords(lib, send);
  onProgress({ phase: 'records', text: `Sending ${outgoing.stickers.length} stickers, ${outgoing.collections.length} collections that are new or newer here` });
  await transport.send({ type: 'records', records: outgoing });
  const incoming = (await expect('records')).records;
  onProgress({ phase: 'merging', text: `Merging ${incoming.stickers.length} stickers, ${incoming.collections.length} collections from the other device` });
  Object.assign(report, await applyRecords(lib, incoming, skew));

  const missing = await missingHashes(lib);
  await transport.send({ type: 'want', hashes: missing });
  const requested = (await expect('want')).hashes;
  const asked = new Set(missing);

  // Both directions run at once. A device that only listened after it finished sending would let the other's files
  // pile up in memory, and a slow link would stall both at the same moment.
  const traffic = { inFiles: 0, outFiles: 0, inBytes: 0, outBytes: 0, inTotal: 0, outTotal: 0 };
  const files = () => ({ bytesDone: traffic.inBytes + traffic.outBytes, bytesTotal: traffic.inTotal + traffic.outTotal });

  const sendFiles = async () => {
    const wanted = Array.isArray(requested) ? requested.filter((h): h is string => typeof h === 'string' && HASH.test(h)) : [];
    // Sizes are read first so the other side can show how much is coming.
    const sendable: { hash: string; size: number }[] = [];
    for (const hash of wanted) {
      const blob = await lib.db.blobs.get(hash);
      if (blob && blob.bytes.length <= MAX_FILE_BYTES) sendable.push({ hash, size: blob.bytes.length });
    }
    traffic.outTotal = sendable.reduce((n, f) => n + f.size, 0);
    await transport.send({ type: 'plan', files: sendable.length, size: traffic.outTotal });
    // A few files are in flight at once so the link is never idle while the next one is read from the database.
    const queue = [...sendable];
    const lane = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const blob = await lib.db.blobs.get(next.hash);
        if (!blob) continue;
        onProgress({ phase: 'files-out', text: 'Sending pictures to the other device', done: traffic.outFiles, total: sendable.length, ...files() });
        await transport.send({ type: 'file', hash: next.hash, bytes: blob.bytes });
        traffic.outFiles++;
        traffic.outBytes += next.size;
        report.filesSent++;
        onProgress({ phase: 'files-out', text: 'Sending pictures to the other device', done: traffic.outFiles, total: sendable.length, ...files() });
      }
    };
    await Promise.all(Array.from({ length: Math.min(FILE_WINDOW, sendable.length) }, lane));
    await transport.send({ type: 'done' });
  };

  const receiveFiles = async () => {
    let expected = missing.length;
    let handled = 0;
    for (;;) {
      onProgress({ phase: 'files-in', text: missing.length ? 'Receiving pictures from the other device' : 'Waiting for the other device to finish', done: handled, total: expected, ...files() });
      const message = await transport.receive();
      if (message.type === 'done') break;
      if (message.type === 'plan') {
        if (typeof message.files === 'number' && typeof message.size === 'number') {
          expected = message.files;
          traffic.inTotal = message.size;
        }
        continue;
      }
      if (message.type !== 'file') throw new Error(`Sync out of step: got ${message.type} while receiving files`);
      handled++;
      // Only files we asked for, and only if the bytes really are what the hash says. A damaged one is skipped, not
      // fatal: the next sync asks for it again.
      if (asked.has(message.hash) && (await lib.receiveFile(message.hash, message.bytes))) report.filesReceived++;
      else report.filesFailed++;
      traffic.inFiles++;
      traffic.inBytes += message.bytes.length;
    }
  };

  await Promise.all([sendFiles(), receiveFiles()]);
  onProgress({ phase: 'finishing', text: 'All done' });
  return report;
}

function toWire(s: Sticker): WireSticker {
  const { recipe, ...rest } = s;
  if (!recipe) return rest;
  const { mask, ...others } = recipe;
  return { ...rest, recipe: { ...others, mask: mask && { width: mask.width, height: mask.height, runs: toBase64(mask.runs) } } };
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && typeof (value as any).updatedAt === 'number' && ((value as any).deletedAt === null || typeof (value as any).deletedAt === 'number');
}

/** Checks a sticker from the other device before it goes in the database; null if it does not look right. */
function parseSticker(wire: WireSticker): Sticker | null {
  if (!isRecord(wire) || typeof wire.id !== 'string' || typeof wire.name !== 'string') return null;
  if (typeof wire.hash !== 'string' || !HASH.test(wire.hash)) return null;
  if (wire.source !== undefined && (typeof wire.source !== 'string' || !HASH.test(wire.source))) return null;
  if (wire.mergedInto !== undefined && typeof wire.mergedInto !== 'string') return null;
  if (!Array.isArray(wire.tags) || !wire.tags.every((t) => typeof t === 'string')) return null;
  // Older devices send none of the metadata fields; anything odd from a newer one is dropped rather than stored.
  const { recipe, ...withMeta } = wire;
  const clean = cleanMeta(withMeta);
  const rest: Record<string, unknown> = { ...withMeta };
  for (const key of META_KEYS) delete rest[key];
  Object.assign(rest, clean);
  const journey = cleanJourney(withMeta.journey);
  if (journey.length) rest.journey = journey;
  else delete rest.journey;
  if (!recipe) return rest as unknown as Sticker;
  const { mask, ...others } = recipe;
  return { ...rest, recipe: { ...others, mask: mask && { width: mask.width, height: mask.height, runs: fromBase64(mask.runs) } } } as Sticker;
}

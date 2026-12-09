import { MAX_FILE_BYTES, type Library } from './library';
import { fromBase64, toBase64 } from './mask-codec';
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
  | { type: 'hello'; protocol: 1; now: number }
  | { type: 'summary'; summary: Summary }
  | { type: 'records'; records: Records }
  | { type: 'want'; hashes: string[] }
  | { type: 'file'; hash: string; bytes: Uint8Array }
  | { type: 'done' };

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
  filesReceived: number;
  filesSent: number;
}

export const PROTOCOL = 1;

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

/** Writes the incoming records that are newer than ours (or new to us), leaving `updatedAt` as the other side had it. */
export async function applyRecords(lib: Library, records: Records, skew = 0): Promise<Pick<SyncReport, 'stickers' | 'collections' | 'memberships'>> {
  const { stickers, collections, memberships } = lib.db;
  const report = { stickers: 0, collections: 0, memberships: 0 };
  const shift = <T extends { updatedAt: number; deletedAt: number | null }>(r: T): T => ({
    ...r,
    updatedAt: r.updatedAt - skew,
    deletedAt: r.deletedAt === null ? null : r.deletedAt - skew,
  });
  await lib.db.transaction('rw', stickers, collections, memberships, async () => {
    for (const wire of records.stickers) {
      const incoming = parseSticker(wire);
      if (!incoming) continue;
      const sticker = shift(incoming);
      const local = await stickers.get(sticker.id);
      if (local && local.updatedAt >= sticker.updatedAt) continue;
      await stickers.put(sticker);
      report.stickers++;
    }
    for (const raw of records.collections) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') continue;
      const collection = shift(raw);
      const local = await collections.get(collection.id);
      if (local && local.updatedAt >= collection.updatedAt) continue;
      await collections.put(collection);
      report.collections++;
    }
    for (const raw of records.memberships) {
      if (!isRecord(raw) || typeof raw.collectionId !== 'string' || typeof raw.stickerId !== 'string') continue;
      const membership = shift(raw);
      const local = await memberships.get([membership.collectionId, membership.stickerId]);
      if (local && local.updatedAt >= membership.updatedAt) continue;
      await memberships.put(membership);
      report.memberships++;
    }
  });
  return report;
}

/** Hashes of the pictures (and originals, for edits) that live stickers need and this device has no file for. */
export async function missingHashes(lib: Library): Promise<string[]> {
  const have = new Set(await lib.db.blobs.toCollection().primaryKeys());
  const need = new Set<string>();
  for (const s of await lib.db.stickers.toArray()) {
    if (s.deletedAt !== null) continue;
    for (const hash of [s.hash, s.source]) if (hash && !have.has(hash)) need.add(hash);
  }
  return [...need];
}

/**
 * Brings this library and the one on the other end of `transport` to the same state. Both devices run it at the
 * same time. Safe to run again after an interruption: it only ever moves what is still different.
 */
export async function runSync(lib: Library, transport: Transport, now: () => number = Date.now): Promise<SyncReport> {
  const report: SyncReport = { stickers: 0, collections: 0, memberships: 0, filesReceived: 0, filesSent: 0 };
  const expect = async <T extends Message['type']>(type: T): Promise<Extract<Message, { type: T }>> => {
    const message = await transport.receive();
    if (message.type !== type) throw new Error(`Sync out of step: expected ${type}, got ${message.type}`);
    return message as Extract<Message, { type: T }>;
  };

  await transport.send({ type: 'hello', protocol: PROTOCOL, now: now() });
  const hello = await expect('hello');
  if (hello.protocol !== PROTOCOL) throw new Error('The other device uses a different sync version');
  const skew = hello.now - now();

  const mine = await buildSummary(lib);
  await transport.send({ type: 'summary', summary: mine });
  const theirs = (await expect('summary')).summary;

  const send = {
    stickers: wantedFrom(mine.stickers, theirs.stickers, skew),
    collections: wantedFrom(mine.collections, theirs.collections, skew),
    memberships: wantedFrom(mine.memberships, theirs.memberships, skew),
  };
  await transport.send({ type: 'records', records: await exportRecords(lib, send) });
  Object.assign(report, await applyRecords(lib, (await expect('records')).records, skew));

  const missing = await missingHashes(lib);
  await transport.send({ type: 'want', hashes: missing });
  const requested = (await expect('want')).hashes;
  const asked = new Set(missing);

  for (const hash of requested) {
    if (typeof hash !== 'string' || !HASH.test(hash)) continue;
    const blob = await lib.db.blobs.get(hash);
    if (!blob || blob.bytes.length > MAX_FILE_BYTES) continue;
    await transport.send({ type: 'file', hash, bytes: blob.bytes });
    report.filesSent++;
  }
  await transport.send({ type: 'done' });

  for (;;) {
    const message = await transport.receive();
    if (message.type === 'done') break;
    if (message.type !== 'file') throw new Error(`Sync out of step: got ${message.type} while receiving files`);
    // Only files we asked for, and only if the bytes really are what the hash says.
    if (asked.has(message.hash) && (await lib.receiveFile(message.hash, message.bytes))) report.filesReceived++;
  }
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
  if (!Array.isArray(wire.tags) || !wire.tags.every((t) => typeof t === 'string')) return null;
  const { recipe, ...rest } = wire;
  if (!recipe) return rest as Sticker;
  const { mask, ...others } = recipe;
  return { ...rest, recipe: { ...others, mask: mask && { width: mask.width, height: mask.height, runs: fromBase64(mask.runs) } } } as Sticker;
}

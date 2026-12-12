import { exportBackup, importArchive } from './backup';
import { appendHop, type Hop } from './journey';
import type { Library } from './library';
import type { Transport } from './sync';
import type { ImportReport } from './types';

// One-time send of some collections to another Sticker Kit, over any Transport. The sender says what is coming, the
// receiver decides, and only then do the bytes move. What arrives is the same ZIP as a shared file, imported the
// same way, so nothing the receiver already has is added twice and the rest of their library is untouched.

export interface Offer {
  names: string[];
  size: number;
}

export type SendResult = { accepted: false } | { accepted: true; size: number; stickers: number };

const MAX_OFFER_BYTES = 600 * 1024 * 1024;

export interface SendOptions {
  /**
   * Journeys. `hop` is the "shared" hop to add before sending (only when the person has them on). `quietCollections`
   * are the ones journeys are off for: nothing is added to them and no trail leaves with them. `off` sends none at all.
   */
  journey?: { hop?: Hop | null; quietCollections?: readonly string[]; off?: boolean };
}

/**
 * Gets collections ready to go to someone else: adds the "shared" hop where journeys allow, and says what the export
 * should do about trails. Used by every way of handing collections to another person, not only the live send.
 */
export async function prepareShare(lib: Library, collectionIds: string[], journey: SendOptions['journey']) {
  const quiet = journey?.quietCollections ?? [];
  const sending = new Set<string>();
  for (const id of collectionIds) for (const s of await lib.list({ view: { type: 'collection', id } })) sending.add(s.id);
  if (journey?.hop && !journey.off) {
    const ids = new Set<string>();
    for (const id of collectionIds.filter((c) => !quiet.includes(c))) for (const s of await lib.list({ view: { type: 'collection', id } })) ids.add(s.id);
    // A sticker also in a quiet collection being sent stays quiet.
    for (const id of quiet) for (const s of await lib.list({ view: { type: 'collection', id } })) ids.delete(s.id);
    await appendHop(lib, [...ids], journey.hop);
  }
  return { sending, journey: !journey?.off, quietCollections: quiet.filter((id) => collectionIds.includes(id)) };
}

export async function sendCollections(lib: Library, transport: Transport, collectionIds: string[], options: SendOptions = {}): Promise<SendResult> {
  const names = (await lib.collections()).filter((c) => collectionIds.includes(c.id)).map((c) => c.name);
  if (!names.length) throw new Error('Choose at least one collection to send');
  const { sending, ...exportOptions } = await prepareShare(lib, collectionIds, options.journey);
  const bytes = await exportBackup(lib, { collectionIds, ...exportOptions });
  await transport.send({ type: 'offer', names, size: bytes.length });
  const reply = await transport.receive();
  if (reply.type !== 'reply') throw new Error(`Send out of step: got ${reply.type}`);
  if (!reply.accept) return { accepted: false };
  await transport.send({ type: 'bundle', bytes });
  const done = await transport.receive();
  if (done.type !== 'done') throw new Error(`Send out of step: got ${done.type}`);
  return { accepted: true, size: bytes.length, stickers: sending.size };
}

/** Waits for an offer. `decide` shows it to the person; the answer goes back to the sender. Null if declined. */
export async function receiveCollections(
  lib: Library,
  transport: Transport,
  decide: (offer: Offer) => Promise<boolean>,
  /** Journeys: the "received" hop to add to what arrives, and whether trails that come with it are kept at all. */
  journey: { hop?: Hop | null; keep?: boolean } = {},
): Promise<{ offer: Offer; report: ImportReport } | null> {
  const first = await transport.receive();
  if (first.type !== 'offer') throw new Error(`Receive out of step: got ${first.type}`);
  const offer: Offer = {
    names: Array.isArray(first.names) ? first.names.filter((n) => typeof n === 'string').slice(0, 200) : [],
    size: typeof first.size === 'number' ? first.size : 0,
  };
  const accept = offer.size <= MAX_OFFER_BYTES && (await decide(offer));
  await transport.send({ type: 'reply', accept });
  if (!accept) return null;
  const bundle = await transport.receive();
  if (bundle.type !== 'bundle') throw new Error(`Receive out of step: got ${bundle.type}`);
  const report = await importArchive(lib, bundle.bytes, { journey: journey.keep !== false });
  if (journey.hop && journey.keep !== false) await appendHop(lib, report.added, journey.hop);
  await transport.send({ type: 'done' });
  return { offer, report };
}

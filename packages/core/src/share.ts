import { exportBackup, importArchive } from './backup';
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

export type SendResult = { accepted: false } | { accepted: true; size: number };

const MAX_OFFER_BYTES = 600 * 1024 * 1024;

export async function sendCollections(lib: Library, transport: Transport, collectionIds: string[]): Promise<SendResult> {
  const names = (await lib.collections()).filter((c) => collectionIds.includes(c.id)).map((c) => c.name);
  if (!names.length) throw new Error('Choose at least one collection to send');
  const bytes = await exportBackup(lib, { collectionIds });
  await transport.send({ type: 'offer', names, size: bytes.length });
  const reply = await transport.receive();
  if (reply.type !== 'reply') throw new Error(`Send out of step: got ${reply.type}`);
  if (!reply.accept) return { accepted: false };
  await transport.send({ type: 'bundle', bytes });
  const done = await transport.receive();
  if (done.type !== 'done') throw new Error(`Send out of step: got ${done.type}`);
  return { accepted: true, size: bytes.length };
}

/** Waits for an offer. `decide` shows it to the person; the answer goes back to the sender. Null if declined. */
export async function receiveCollections(
  lib: Library,
  transport: Transport,
  decide: (offer: Offer) => Promise<boolean>,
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
  const report = await importArchive(lib, bundle.bytes);
  await transport.send({ type: 'done' });
  return { offer, report };
}

// The few places the rest of the app touches journeys. Each does nothing unless the person has turned them on.
import { appendHop, exportBackup, newHop, prepareShare, removeHops, type Hop, type HopKind, type Library } from '@stickerkit/core';
import { getJourney, rememberHop, setJourney } from './store';

/** A fresh hop for the person's own place, or null when journeys are off. The id is noted so they can take it back. */
export function myHop(kind: HopKind): Hop | null {
  const { on, place } = getJourney();
  if (!on || !place) return null;
  const hop = newHop(kind, place);
  rememberHop(hop.id);
  return hop;
}

/** Stickers that were just added start their trail where the person is. */
export async function startTrails(lib: Library, ids: readonly string[]): Promise<void> {
  const hop = ids.length ? myHop('made') : null;
  if (!hop) return;
  await appendHop(lib, ids, hop);
}

/** What goes with a one-time send: the hop, the collections that stay quiet, or nothing at all when journeys are off. */
export function sendJourney() {
  const { on, quiet } = getJourney();
  return { off: !on, quietCollections: quiet, hop: myHop('shared') };
}

/** What goes with receiving: the hop, and whether trails that arrive are kept. */
export function receiveJourney() {
  return { keep: getJourney().on, hop: myHop('received') };
}

/** Takes back every hop this person made, from this device. */
export async function clearMyHops(lib: Library): Promise<number> {
  const mine = new Set(getJourney().mine);
  const removed = await removeHops(lib, mine);
  setJourney((s) => ({ ...s, mine: [] }));
  return removed;
}

/** Collections as a file to hand to someone: same rules as a live send (hop added, trails dropped where journeys are off). */
export async function exportToShare(lib: Library, collectionIds: string[]): Promise<Uint8Array> {
  const { sending: _sending, ...rest } = await prepareShare(lib, collectionIds, sendJourney());
  return exportBackup(lib, { collectionIds, ...rest });
}

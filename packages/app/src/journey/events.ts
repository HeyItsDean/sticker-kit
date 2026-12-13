// A small bus for the things that move a person's journey along. Anything in the app can say what happened;
// the journey tab listens, counts it and checks for new badges. Nothing here leaves the device.
//
// Other parts of the app (for example the pack opening) can announce an event without importing anything from here:
//   window.dispatchEvent(new CustomEvent('stickerkit:pack-opened', { detail: { count: 1 } }))

export type JourneyEvent =
  /** Stickers added to the library. */
  | { type: 'added'; count: number }
  /** Stickers made or changed in an editor. */
  | { type: 'made'; count: number }
  /** Stickers sent to someone, or shared out to another app. */
  | { type: 'shared'; count: number }
  /** Stickers that arrived from someone. */
  | { type: 'received'; count: number }
  /** A pack or set of collections was sent to someone. */
  | { type: 'pack-shared'; count: number }
  /** A received pack was opened. */
  | { type: 'pack-opened'; count: number };

type Listener = (event: JourneyEvent) => void;
const listeners = new Set<Listener>();

export function emitJourney(event: JourneyEvent): void {
  if (!(event.count > 0)) return;
  listeners.forEach((listener) => listener(event));
}

export function onJourney(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

if (typeof window !== 'undefined') {
  window.addEventListener('stickerkit:pack-opened', (e) => {
    const count = Number((e as CustomEvent<{ count?: number } | undefined>).detail?.count ?? 1);
    emitJourney({ type: 'pack-opened', count: Number.isFinite(count) && count > 0 ? Math.min(Math.floor(count), 1000) : 1 });
  });
}

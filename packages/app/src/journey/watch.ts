// Counts what happens and tells the person when a badge is earned. Counting never needs journeys to be on: it is all
// local, and badges for making and collecting have nothing to do with location.
import { useEffect } from 'react';
import type { Library } from '@stickerkit/core';
import { buildStats, BADGES, earned } from './achievements';
import { onJourney } from './events';
import { applyEvent, getJourney, setJourney } from './store';

// Badges earned during this run, so the badge list can play its unlock animation for them.
const fresh = new Set<string>();
export const freshBadges = (): ReadonlySet<string> => fresh;

/** Works out which badges are newly earned and notes them. Returns them so the caller can announce. */
export async function checkBadges(lib: Library): Promise<string[]> {
  const [stickers, collections] = await Promise.all([lib.list(), lib.collections()]);
  const state = getJourney();
  const now = earned(buildStats(stickers, collections.length, state)).filter((b) => !(b.id in state.unlocked));
  if (!now.length) return [];
  const at = Date.now();
  setJourney((s) => ({ ...s, unlocked: { ...s.unlocked, ...Object.fromEntries(now.map((b) => [b.id, at])) } }));
  return now.map((b) => b.id);
}

/** Listens for journey events for as long as the app is open. `announce` is told about new badges. */
export function useBadgeWatcher(lib: Library, announce: (message: string) => void, total: number | undefined) {
  // Badges already earned when this was first installed are noted quietly; they were not just earned.
  useEffect(() => {
    if (total === undefined) return;
    void checkBadges(lib);
  }, [lib, total === undefined]);

  useEffect(
    () =>
      onJourney((event) => {
        setJourney((s) => applyEvent(s, event, Date.now()));
        void checkBadges(lib).then((ids) => {
          if (!ids.length) return;
          ids.forEach((id) => fresh.add(id));
          const first = BADGES.find((b) => b.id === ids[0])!;
          announce(`${first.emoji} Badge earned: ${first.title}${ids.length > 1 ? ` and ${ids.length - 1} more` : ''}`);
        });
      }),
    [lib, announce],
  );
}

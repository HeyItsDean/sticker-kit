// Putting stickers in order by dragging. The decisions live here, away from the screen, so they can be tested.

/** The list with the item at `from` moved to `to`. */
export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list.slice();
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export interface Spot {
  x: number;
  y: number;
}

/** The index of the centre closest to a point. Always finds one, so there is no dead space between tiles. */
export function nearest(centres: readonly Spot[], point: Spot): number {
  let best = -1;
  let bestDistance = Infinity;
  centres.forEach((c, i) => {
    const d = (c.x - point.x) ** 2 + (c.y - point.y) ** 2;
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  });
  return best;
}

/** How far to scroll this frame: faster the nearer the edge of the view, none in the middle. */
export function scrollSpeed(position: number, top: number, bottom: number, zone = 72, fastest = 18): number {
  if (position < top + zone) return -Math.round(((top + zone - Math.max(position, top - zone)) / zone) * fastest * 0.5) || -1;
  if (position > bottom - zone) return Math.round(((Math.min(position, bottom + zone) - (bottom - zone)) / zone) * fastest * 0.5) || 1;
  return 0;
}

/** Whether two orders differ. */
export const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

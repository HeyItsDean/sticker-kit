// Moving between stickers with the arrow keys. Works from where the tiles are on the screen, so it holds for any column count
// and for the list layout.

export type Move = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown';

export const MOVES: readonly string[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Which of `boxes` (in reading order) to go to from `from`, or -1 to stay. */
export function nextTile(boxes: Box[], from: number, move: Move, pageRows = 3): number {
  if (!boxes.length || from < 0) return -1;
  const last = boxes.length - 1;
  if (move === 'Home') return 0;
  if (move === 'End') return last;
  if (move === 'ArrowLeft') return Math.max(0, from - 1);
  if (move === 'ArrowRight') return Math.min(last, from + 1);

  // Rows are tiles that start at about the same height.
  const rows: number[][] = [];
  boxes.forEach((box, i) => {
    const row = rows[rows.length - 1];
    if (row && Math.abs(boxes[row[0]].top - box.top) < box.height / 2) row.push(i);
    else rows.push([i]);
  });
  const rowOf = rows.findIndex((r) => r.includes(from));
  const step = move === 'ArrowUp' ? -1 : move === 'ArrowDown' ? 1 : move === 'PageUp' ? -pageRows : pageRows;
  const target = Math.min(rows.length - 1, Math.max(0, rowOf + step));
  if (target === rowOf) return move === 'ArrowUp' || move === 'PageUp' ? 0 : move === 'ArrowDown' || move === 'PageDown' ? last : -1;
  // In the new row, the tile whose middle is nearest to this one's.
  const middle = boxes[from].left + boxes[from].width / 2;
  return rows[target].reduce((best, i) => (Math.abs(boxes[i].left + boxes[i].width / 2 - middle) < Math.abs(boxes[best].left + boxes[best].width / 2 - middle) ? i : best));
}

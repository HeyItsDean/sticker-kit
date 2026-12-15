import { useRef, type MouseEvent as ReactMouse, type PointerEvent as ReactPointer } from 'react';

/** How long a finger rests on something before it counts as a long press. */
export const HOLD_MS = 450;
const MOVED = 10;

const noSelect = (event: Event) => event.preventDefault();
/** A long press makes some phones start selecting the text under the finger, which fights the menu. Held off while a press is down. */
const holdOffSelection = (on: boolean) => {
  if (on) document.addEventListener('selectstart', noSelect, true);
  else setTimeout(() => document.removeEventListener('selectstart', noSelect, true), 800);
  if (on) getSelection()?.removeAllRanges();
};

export interface Point {
  x: number;
  y: number;
}

/**
 * Opens a menu for whatever is held down (finger or mouse), right-clicked, or has the menu key pressed.
 * A press that opened the menu is not also a tap, and scrolling or dragging cancels the hold.
 * Spread `props` on the element. Pass `enabled` false while selecting or reordering.
 */
export function useHold(onHold: (at: Point, element: HTMLElement) => void, enabled = true) {
  const state = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; touch: boolean } | null>(null);
  const fired = useRef(false);

  const cancel = () => {
    if (state.current) clearTimeout(state.current.timer);
  };

  const props = {
    onPointerDown(event: ReactPointer<HTMLElement>) {
      fired.current = false;
      if (!enabled || (event.pointerType === 'mouse' && event.button !== 0)) return;
      cancel();
      holdOffSelection(true);
      const element = event.currentTarget;
      state.current = {
        x: event.clientX,
        y: event.clientY,
        touch: event.pointerType !== 'mouse',
        timer: setTimeout(() => {
          fired.current = true;
          getSelection()?.removeAllRanges();
          navigator.vibrate?.(12);
          onHold({ x: event.clientX, y: event.clientY }, element);
        }, HOLD_MS),
      };
    },
    onPointerMove(event: ReactPointer<HTMLElement>) {
      const start = state.current;
      if (start && !fired.current && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVED) cancel();
    },
    onPointerUp: () => (cancel(), holdOffSelection(false)),
    onPointerCancel: () => (cancel(), holdOffSelection(false)),
    onPointerLeave: () => (cancel(), holdOffSelection(false)),
    onContextMenu(event: ReactMouse<HTMLElement>) {
      // The system's own menu never opens here: ours does, once, whether it came from a hold, a right click or the menu key.
      event.preventDefault();
      if (!enabled || fired.current) return;
      cancel();
      fired.current = true;
      const box = event.currentTarget.getBoundingClientRect();
      // The menu key reports no position, so the menu opens by the item.
      const keyboard = event.clientX === 0 && event.clientY === 0;
      onHold(keyboard ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: event.clientX, y: event.clientY }, event.currentTarget);
    },
    /** Swallows the click that follows a press which opened the menu. */
    onClickCapture(event: ReactMouse<HTMLElement>) {
      if (fired.current) {
        fired.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
  return { props, cancel };
}

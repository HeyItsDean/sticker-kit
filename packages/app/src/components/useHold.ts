import { useRef, type MouseEvent as ReactMouse, type PointerEvent as ReactPointer } from 'react';

/** How long a finger rests on something before it counts as a long press. */
export const HOLD_MS = 450;
const MOVED = 10;

const noSelect = (event: Event) => event.preventDefault();
let blockers = 0;
let off: ReturnType<typeof setTimeout> | undefined;
/**
 * A long press makes some phones start selecting the text under the finger (and show Translate / Copy bars), which fights
 * the menu. While a press is down, and a moment after, selection is switched off for the whole page (see `html.holding`).
 */
export const holdOffSelection = (on: boolean) => {
  clearTimeout(off);
  if (on) {
    if (!blockers++) document.addEventListener('selectstart', noSelect, true);
    document.documentElement.classList.add('holding');
    getSelection()?.removeAllRanges();
  } else if (blockers) {
    off = setTimeout(() => {
      blockers = 0;
      document.removeEventListener('selectstart', noSelect, true);
      document.documentElement.classList.remove('holding');
    }, 800);
  }
};

/** Whether a finger or mouse button is down right now, and when the last one lifted. Lets a menu ignore the lift of the press that opened it. */
export const press = { down: 0, downAt: 0, liftedAt: 0 };
if (typeof window !== 'undefined') {
  addEventListener('pointerdown', () => ((press.down += 1), (press.downAt = Date.now())), true);
  const lift = () => {
    press.down = Math.max(0, press.down - 1);
    press.liftedAt = Date.now();
  };
  addEventListener('pointerup', lift, true);
  addEventListener('pointercancel', lift, true);
}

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
  /** The kind of pointer that last pressed: touch screens must not start a drag from a hold. */
  const kind = useRef('');

  const cancel = () => {
    if (state.current) clearTimeout(state.current.timer);
  };

  const props = {
    onPointerDown(event: ReactPointer<HTMLElement>) {
      fired.current = false;
      kind.current = event.pointerType;
      if (!enabled || (event.pointerType === 'mouse' && event.button !== 0)) return;
      cancel();
      holdOffSelection(true);
      const element = event.currentTarget;
      // Keeps the move and lift events coming to this element even if the menu appears over it.
      if (event.pointerType !== 'mouse') element.setPointerCapture?.(event.pointerId);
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
  return { props, cancel, kind };
}

/** True while a finger or button pressed within the last few seconds is still down. */
export const pressing = () => press.down > 0 && Date.now() - press.downAt < 5000;

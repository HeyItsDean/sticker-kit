import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';
import { holdOffSelection, pressing, type Point } from './useHold';

export interface MenuItem {
  label: string;
  icon: IconName;
  onSelect(): void;
  danger?: boolean;
  /** A line is drawn above this item. */
  divider?: boolean;
}

interface Props {
  title: string;
  at: Point;
  items: MenuItem[];
  onClose(): void;
}

/** A small menu of actions that opens where something was held down or right-clicked. */
export function ContextMenu({ title, at, items, onClose: close }: Props) {
  // The caller passes a new function on every render, so the listeners below keep the latest one.
  const latest = useRef(close);
  latest.current = close;
  const onClose = useRef(() => latest.current()).current;
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ left: at.x, top: at.y, visibility: 'hidden' });
  const openedAt = useRef(Date.now());
  // Opened by a finger that is still down: nothing under it may be chosen until it has lifted and the touch's own click has passed.
  const heldOpen = useRef(pressing());
  /** When that finger lifted (0 until it does). */
  const lifted = useRef(0);
  useEffect(() => {
    if (!heldOpen.current) return;
    const lift = () => {
      lifted.current ||= Date.now();
    };
    addEventListener('pointerup', lift, true);
    addEventListener('pointercancel', lift, true);
    return () => {
      removeEventListener('pointerup', lift, true);
      removeEventListener('pointercancel', lift, true);
    };
  }, []);
  const returnTo = useRef<Element | null>(document.activeElement);

  // Keeps the whole menu on screen: it opens below and to the right of the press, or flips to the other side.
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const gap = 8;
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const left = Math.max(gap, Math.min(at.x, innerWidth - w - gap));
    const top = at.y + h + 32 > innerHeight ? Math.max(gap, at.y - h - 32) : at.y + 32;
    setPlace({ left, top, visibility: 'visible' });
  }, [at.x, at.y]);

  // A hidden element can't take focus, so the first item is focused once the menu is shown.
  useEffect(() => {
    if (place.visibility === 'visible') box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [place.visibility]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    addEventListener('keydown', escape);
    return () => removeEventListener('keydown', escape);
  }, [onClose]);

  useEffect(() => {
    const back = returnTo.current as HTMLElement | null;
    // Phones fire resize and scroll as a press settles (their own selection bar, the address bar), which shut the menu at once.
    const opened = Date.now();
    const away = (event: Event) => {
      if (Date.now() - opened < 700) return;
      if (event.type === 'scroll' && event.target instanceof Node && box.current?.contains(event.target)) return;
      onClose();
    };
    // Scrolling or resizing moves what the menu was pointing at.
    addEventListener('resize', away);
    // Text under the finger must not get selected by the hold that opened the menu.
    const noSelect = (event: Event) => event.preventDefault();
    holdOffSelection(true);
    addEventListener('scroll', away, true);
    document.addEventListener('selectstart', noSelect);
    return () => {
      holdOffSelection(false);
      document.removeEventListener('selectstart', noSelect);
      removeEventListener('resize', away);
      removeEventListener('scroll', away, true);
      back?.focus?.({ preventScroll: true });
    };
  }, [onClose]);

  const key = (event: React.KeyboardEvent) => {
    const buttons = Array.from(box.current!.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const now = buttons.indexOf(document.activeElement as HTMLElement);
    const go = (to: number) => {
      event.preventDefault();
      buttons[(to + buttons.length) % buttons.length]?.focus();
    };
    if (event.key === 'ArrowDown') go(now + 1);
    else if (event.key === 'ArrowUp') go(now - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(buttons.length - 1);
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      onClose();
    }
  };

  return createPortal(
    <>
      <div
        className="menu-scrim"
        onPointerDown={onClose}
        onMouseDown={(event) => event.preventDefault()}
        onContextMenu={(event) => {
          event.preventDefault();
          // Android sends its own context-menu event a moment after the hold that opened this menu: it is not a dismissal.
          if (Date.now() - openedAt.current > 800) onClose();
        }}
      />
      <div ref={box} className="context-menu" role="menu" aria-label={title} style={place} onKeyDown={key} onContextMenu={(event) => event.preventDefault()}>
        <p className="context-title" aria-hidden="true">
          {title}
        </p>
        {items.map((item) => (
          <div key={item.label} role="none">
            {item.divider && <hr />}
            <button
              type="button"
              role="menuitem"
              className={item.danger ? 'danger' : undefined}
              onClick={() => {
                // The finger that held down to open the menu lifts over an item, and the browser then clicks there: not a choice.
                if (pressing() || Date.now() - openedAt.current < 400) return;
                if (heldOpen.current && (!lifted.current || Date.now() - lifted.current < 350)) return;
                onClose();
                item.onSelect();
              }}
            >
              <Icon name={item.icon} />
              {item.label}
            </button>
          </div>
        ))}
      </div>
    </>,
    document.body,
  );
}

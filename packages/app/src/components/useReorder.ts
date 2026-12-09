import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboard, type PointerEvent as ReactPointer } from 'react';
import { move, nearest, sameOrder, scrollSpeed } from '../reorder';

/**
 * Dragging items into a new order inside a grid or a list. `ids` is the order on record. While an item is being
 * dragged the order shown (`order`) follows the finger, and `onCommit` is told the final order on release.
 * Arrow keys move the focused item too, so it can be done without a pointer.
 */
export function useReorder(ids: string[], enabled: boolean, onCommit: (order: string[]) => void) {
  const [order, setOrder] = useState(ids);
  const [dragging, setDragging] = useState<string | null>(null);
  const container = useRef<HTMLDivElement | null>(null);
  const items = useRef(new Map<string, HTMLElement>());
  const live = useRef<{ id: string; grab: { x: number; y: number }; client: { x: number; y: number }; order: string[] } | null>(null);
  const focusAfter = useRef<string | null>(null);
  const latest = useRef({ onCommit });
  latest.current = { onCommit };

  // Follows the order on record, except while the person is in the middle of dragging.
  useEffect(() => {
    if (!live.current) setOrder(ids);
  }, [ids]);

  const register = useCallback((id: string) => (node: HTMLElement | null) => {
    if (node) items.current.set(id, node);
    else items.current.delete(id);
  }, []);

  /** Where the pointer is, in the container's own coordinates. */
  const local = (client: { x: number; y: number }) => {
    const box = container.current!.getBoundingClientRect();
    return { x: client.x - box.left, y: client.y - box.top };
  };

  /** Moves the dragged item to follow the finger. It sits in its slot in the layout, so it is shifted from there. */
  const place = useCallback(() => {
    const drag = live.current;
    const node = drag && items.current.get(drag.id);
    if (!drag || !node || !container.current) return;
    const at = local(drag.client);
    node.style.transform = `translate(${at.x - drag.grab.x - node.offsetLeft}px, ${at.y - drag.grab.y - node.offsetTop}px)`;
  }, []);

  // The layout changes when the order does, so the dragged item is placed again against its new slot.
  useLayoutEffect(() => {
    place();
    if (focusAfter.current) {
      items.current.get(focusAfter.current)?.focus();
      focusAfter.current = null;
    }
  }, [order, place]);

  const retarget = useCallback(() => {
    const drag = live.current;
    if (!drag || !container.current) return;
    const point = local(drag.client);
    const current = drag.order;
    const centres = current.map((id) => {
      const node = items.current.get(id)!;
      return { x: node.offsetLeft + node.offsetWidth / 2, y: node.offsetTop + node.offsetHeight / 2 };
    });
    const to = nearest(centres, point);
    const from = current.indexOf(drag.id);
    if (to >= 0 && to !== from) {
      drag.order = move(current, from, to);
      setOrder(drag.order);
    }
  }, []);

  const start = (id: string) => (event: ReactPointer) => {
    if (!enabled || (event.pointerType === 'mouse' && event.button !== 0) || !container.current) return;
    const node = items.current.get(id)!;
    const client = { x: event.clientX, y: event.clientY };
    const at = local(client);
    live.current = { id, grab: { x: at.x - node.offsetLeft, y: at.y - node.offsetTop }, client, order };
    setDragging(id);

    const scroller = container.current.closest<HTMLElement>('.main');
    let frame = 0;
    const tick = () => {
      const drag = live.current;
      if (!drag || !scroller) return;
      const box = scroller.getBoundingClientRect();
      const speed = scrollSpeed(drag.client.y, box.top, box.bottom);
      if (speed) {
        scroller.scrollTop += speed;
        place();
        retarget();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const track = (e: PointerEvent) => {
      if (!live.current || e.pointerId !== event.pointerId) return;
      e.preventDefault();
      live.current.client = { x: e.clientX, y: e.clientY };
      place();
      retarget();
    };
    const finish = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', track);
      removeEventListener('pointerup', finish);
      removeEventListener('pointercancel', finish);
      const done = live.current;
      live.current = null;
      items.current.get(id)?.style.removeProperty('transform');
      setDragging(null);
      if (done && !sameOrder(done.order, ids)) latest.current.onCommit(done.order);
    };
    addEventListener('pointermove', track, { passive: false });
    addEventListener('pointerup', finish);
    addEventListener('pointercancel', finish);
  };

  const key = (id: string) => (event: ReactKeyboard) => {
    if (!enabled) return;
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step) return;
    const from = order.indexOf(id);
    const next = move(order, from, from + step);
    if (sameOrder(next, order)) return;
    event.preventDefault();
    focusAfter.current = id;
    setOrder(next);
    latest.current.onCommit(next);
  };

  return { order, dragging, container, register, start, key };
}

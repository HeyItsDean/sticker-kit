/**
 * Where the Sticker Kit panel sits on a page, and how that is remembered.
 *
 * The panel can dock to the left or right edge, float as its own window, shrink to a small bubble, or step aside
 * for the browser's own side panel. Everything here is plain data and arithmetic so it can be tested without a
 * page; the content script does the drawing.
 */

export type PanelMode = 'left' | 'right' | 'float' | 'browser';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PanelLayout {
  mode: PanelMode;
  minimized: boolean;
  /** Width of the docked panel. */
  width: number;
  /** Where the floating panel sits. */
  float: Rect;
  /** Where the minimized bubble sits: which edge, and how far down as a share of the window height. */
  bubble: { side: 'left' | 'right'; y: number };
}

export interface Viewport {
  width: number;
  height: number;
}

export const LAYOUT_KEY = 'panelLayout';

export const MIN_DOCK_WIDTH = 300;
export const MAX_DOCK_WIDTH = 720;
export const MIN_FLOAT = { w: 300, h: 360 };
/** How far from a window edge a dragged panel snaps to dock. */
export const SNAP_DISTANCE = 28;
export const BUBBLE_SIZE = 52;
/** Pixels of a floating panel that must stay on screen so it can always be grabbed. */
const KEEP_VISIBLE = 80;

export const DEFAULT_LAYOUT: PanelLayout = {
  mode: 'right',
  minimized: false,
  width: 380,
  float: { x: 80, y: 80, w: 380, h: 560 },
  bubble: { side: 'right', y: 0.8 },
};

const MODES: readonly PanelMode[] = ['left', 'right', 'float', 'browser'];

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** Whatever was stored, turned into a layout that is safe to use. Anything missing or odd falls back to the default. */
export function normalizeLayout(raw: unknown): PanelLayout {
  const d = DEFAULT_LAYOUT;
  if (!raw || typeof raw !== 'object') return structuredClone(d);
  const r = raw as Record<string, any>;
  const f = (r.float ?? {}) as Record<string, unknown>;
  const b = (r.bubble ?? {}) as Record<string, unknown>;
  return {
    mode: MODES.includes(r.mode) ? r.mode : d.mode,
    minimized: r.minimized === true,
    width: clamp(num(r.width, d.width), MIN_DOCK_WIDTH, MAX_DOCK_WIDTH),
    float: {
      x: num(f.x, d.float.x),
      y: num(f.y, d.float.y),
      w: Math.max(MIN_FLOAT.w, num(f.w, d.float.w)),
      h: Math.max(MIN_FLOAT.h, num(f.h, d.float.h)),
    },
    bubble: { side: b.side === 'left' ? 'left' : 'right', y: clamp(num(b.y, d.bubble.y), 0, 1) },
  };
}

/** The docked width that fits this window: never wider than most of it, so the page stays reachable. */
export function dockWidth(layout: PanelLayout, view: Viewport): number {
  return clamp(layout.width, MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, Math.round(view.width * 0.9)));
}

/** A floating rectangle pulled back inside the window: no bigger than it, and with a grabbable part always in view. */
export function fitFloat(rect: Rect, view: Viewport): Rect {
  const w = clamp(rect.w, Math.min(MIN_FLOAT.w, view.width), view.width);
  const h = clamp(rect.h, Math.min(MIN_FLOAT.h, view.height), view.height);
  return {
    w,
    h,
    x: clamp(rect.x, KEEP_VISIBLE - w, view.width - KEEP_VISIBLE),
    y: clamp(rect.y, 0, view.height - 48),
  };
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** The rectangle after dragging one of its edges or corners by (dx, dy), held to the minimum size and the window. */
export function resizeFloat(start: Rect, edge: Edge, dx: number, dy: number, view: Viewport): Rect {
  let { x, y, w, h } = start;
  if (edge.includes('e')) w = clamp(start.w + dx, MIN_FLOAT.w, view.width - start.x);
  if (edge.includes('s')) h = clamp(start.h + dy, MIN_FLOAT.h, view.height - start.y);
  if (edge.includes('w')) {
    const right = start.x + start.w;
    x = clamp(start.x + dx, 0, right - MIN_FLOAT.w);
    w = right - x;
  }
  if (edge.includes('n')) {
    const bottom = start.y + start.h;
    y = clamp(start.y + dy, 0, bottom - MIN_FLOAT.h);
    h = bottom - y;
  }
  return { x, y, w, h };
}

/** Which edge a dragged panel would dock to if let go at this pointer position, if any. */
export function snapTarget(pointerX: number, view: Viewport): 'left' | 'right' | null {
  if (pointerX <= SNAP_DISTANCE) return 'left';
  if (pointerX >= view.width - SNAP_DISTANCE) return 'right';
  return null;
}

/** The floating rectangle a docked panel turns into when it is pulled off its edge. */
export function undockedRect(layout: PanelLayout, view: Viewport): Rect {
  const w = Math.min(dockWidth(layout, view), view.width);
  const h = clamp(layout.float.h, MIN_FLOAT.h, view.height - 48);
  const x = layout.mode === 'left' ? 16 : view.width - w - 16;
  return fitFloat({ x, y: 24, w, h }, view);
}

/** Top of the bubble in pixels, kept fully on screen. */
export function bubbleTop(layout: PanelLayout, view: Viewport): number {
  return clamp(Math.round(layout.bubble.y * view.height) - BUBBLE_SIZE / 2, 8, view.height - BUBBLE_SIZE - 8);
}

/** The edge the bubble sits on. Docking to a side moves it there too (see saveLayout). */
export function bubbleSide(layout: PanelLayout): 'left' | 'right' {
  return layout.bubble.side;
}

export async function loadLayout(): Promise<PanelLayout> {
  try {
    const stored = await browser.storage.local.get(LAYOUT_KEY);
    return normalizeLayout(stored[LAYOUT_KEY]);
  } catch {
    return normalizeLayout(undefined);
  }
}

export async function saveLayout(change: Partial<PanelLayout>): Promise<PanelLayout> {
  // Read just before writing so two tabs changing different things do not undo each other.
  const current = await loadLayout();
  const docking = change.mode === 'left' || change.mode === 'right';
  const bubble = change.bubble ?? (docking ? { ...current.bubble, side: change.mode as 'left' | 'right' } : current.bubble);
  const next = normalizeLayout({ ...current, ...change, bubble });
  await browser.storage.local.set({ [LAYOUT_KEY]: next });
  return next;
}

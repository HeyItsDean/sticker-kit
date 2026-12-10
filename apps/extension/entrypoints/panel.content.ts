import {
  BUBBLE_SIZE,
  LAYOUT_KEY,
  MAX_DOCK_WIDTH,
  MIN_DOCK_WIDTH,
  bubbleSide,
  bubbleTop,
  dockWidth,
  fitFloat,
  loadLayout,
  normalizeLayout,
  resizeFloat,
  saveLayout,
  snapTarget,
  undockedRect,
  type Edge,
  type PanelLayout,
  type PanelMode,
} from '../lib/panel-layout';

/**
 * The panel on a web page: docked to the left or right edge, floating, or shrunk to a bubble.
 *
 * Run on demand (the toolbar button asks the background to inject it), so it costs nothing on pages where it is
 * never opened. The app itself lives in a frame, so the page's styles and key handlers cannot reach it; the title
 * bar, resize handles and bubble live in a shadow root for the same reason.
 */
declare global {
  var __stickerKitPanel: { toggle(): void } | undefined;
}

const ICONS = {
  left: '<path d="M4 5h16v14H4z"/><path d="M10 5v14" /><path d="M4 5h6v14H4z" fill="currentColor" stroke="none" opacity=".35"/>',
  right: '<path d="M4 5h16v14H4z"/><path d="M14 5v14"/><path d="M14 5h6v14h-6z" fill="currentColor" stroke="none" opacity=".35"/>',
  float: '<rect x="3" y="7" width="13" height="11" rx="1.5"/><path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4H19a2 2 0 0 1 2 2v7.5a1.5 1.5 0 0 1-1.5 1.5H16"/>',
  browser: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  minimize: '<path d="M6 12h12"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};
const svg = (name: keyof typeof ICONS) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const CSS = /* css */ `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .root {
    --sheet: #eef0f5; --panel: #ffffff; --ink: #171a26; --muted: #566077; --line: #d8dce7; --cut: #bd0f6c; --on-cut: #fff;
    position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
    font: 13px/1.2 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: var(--ink);
  }
  .win {
    position: fixed; display: flex; flex-direction: column; overflow: hidden; pointer-events: auto;
    background: var(--sheet); border: 1px solid var(--line);
    box-shadow: 0 8px 32px rgb(0 0 0 / .28), 0 1px 3px rgb(0 0 0 / .2);
    transition: opacity .14s ease, transform .18s cubic-bezier(.2,.8,.2,1);
  }
  .win[hidden] { display: none; }
  .win.left { left: 0; top: 0; bottom: 0; border-width: 0 1px 0 0; }
  .win.right { right: 0; top: 0; bottom: 0; border-width: 0 0 0 1px; }
  .win.float { border-radius: 14px; }
  .win.enter.left { transform: translateX(-24px); opacity: 0; }
  .win.enter.right { transform: translateX(24px); opacity: 0; }
  .win.enter.float { transform: scale(.97); opacity: 0; }
  .win.busy, .win.busy * { transition: none; }
  .bar {
    display: flex; align-items: center; gap: 2px; flex: none; height: 38px; padding: 0 6px 0 12px;
    background: var(--panel); border-bottom: 1px solid var(--line); user-select: none; touch-action: none;
  }
  .float .bar, .win:not(.float) .bar { cursor: grab; }
  .dragging .bar { cursor: grabbing; }
  .title { flex: 1; font-weight: 650; letter-spacing: .01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .grp { display: flex; gap: 1px; padding: 2px; border-radius: 8px; background: var(--sheet); margin-right: 4px; }
  button { all: unset; box-sizing: border-box; display: grid; place-items: center; cursor: pointer; }
  .bar button { width: 28px; height: 28px; border-radius: 6px; color: var(--muted); }
  .bar button:hover { background: var(--line); color: var(--ink); }
  .bar button[aria-pressed='true'] { background: var(--panel); color: var(--cut); box-shadow: 0 0 0 1px var(--line); }
  button:focus-visible { outline: 2px solid var(--cut); outline-offset: 1px; }
  iframe { flex: 1; width: 100%; border: 0; display: block; background: var(--sheet); color-scheme: normal; }
  .busy iframe { pointer-events: none; }
  .edge { position: absolute; touch-action: none; z-index: 1; }
  .edge.n, .edge.s { left: 10px; right: 10px; height: 8px; cursor: ns-resize; }
  .edge.e, .edge.w { top: 10px; bottom: 10px; width: 8px; cursor: ew-resize; }
  .edge.n { top: -3px; } .edge.s { bottom: -3px; } .edge.e { right: -3px; } .edge.w { left: -3px; }
  .edge.ne, .edge.nw, .edge.se, .edge.sw { width: 16px; height: 16px; }
  .edge.ne { top: -3px; right: -3px; cursor: nesw-resize; } .edge.nw { top: -3px; left: -3px; cursor: nwse-resize; }
  .edge.se { bottom: -3px; right: -3px; cursor: nwse-resize; } .edge.sw { bottom: -3px; left: -3px; cursor: nesw-resize; }
  .bubble {
    position: fixed; width: ${BUBBLE_SIZE}px; height: ${BUBBLE_SIZE}px; border-radius: 50%; pointer-events: auto; touch-action: none;
    background: var(--panel); border: 2px solid var(--cut); box-shadow: 0 4px 16px rgb(0 0 0 / .3);
    transition: transform .15s cubic-bezier(.2,.8,.2,1), opacity .15s; cursor: grab;
  }
  .bubble[hidden] { display: none; }
  .bubble:hover { transform: scale(1.06); }
  .bubble:active { cursor: grabbing; }
  .bubble img { width: 30px; height: 30px; pointer-events: none; }
  .snap {
    position: fixed; top: 0; bottom: 0; width: 120px; pointer-events: none; opacity: 0; transition: opacity .12s;
    background: color-mix(in srgb, var(--cut) 22%, transparent);
  }
  .snap.left { left: 0; border-right: 2px solid var(--cut); } .snap.right { right: 0; border-left: 2px solid var(--cut); }
  .snap.on { opacity: 1; }
  @media (prefers-reduced-motion: reduce) { .win, .bubble, .snap { transition: none; } }
`;

const MODE_LABEL: Record<Exclude<PanelMode, 'browser'>, string> = { left: 'Dock left', right: 'Dock right', float: 'Float' };

function createPanel() {
  const host = document.createElement('sticker-kit-panel');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>${CSS}</style>
    <div class="root">
      <div class="snap left"></div><div class="snap right"></div>
      <div class="win enter" hidden>
        <div class="bar">
          <span class="title">Sticker Kit</span>
          <div class="grp" role="group" aria-label="Panel position">
            ${(['left', 'float', 'right'] as const)
              .map((m) => `<button data-mode="${m}" title="${MODE_LABEL[m]}" aria-label="${MODE_LABEL[m]}">${svg(m)}</button>`)
              .join('')}
          </div>
          <button data-act="browser" title="Move to the browser's side panel" aria-label="Move to the browser's side panel">${svg('browser')}</button>
          <button data-act="minimize" title="Minimize" aria-label="Minimize">${svg('minimize')}</button>
          <button data-act="close" title="Close" aria-label="Close">${svg('close')}</button>
        </div>
        <iframe title="Sticker Kit"></iframe>
      </div>
      <button class="bubble" title="Open Sticker Kit" aria-label="Open Sticker Kit" hidden><img alt="" /></button>
    </div>`;
  const $ = <T extends Element>(selector: string) => shadow.querySelector<T>(selector)!;
  const root = $<HTMLElement>('.root');
  const win = $<HTMLElement>('.win');
  const bar = $<HTMLElement>('.bar');
  const frame = $<HTMLIFrameElement>('iframe');
  const bubble = $<HTMLButtonElement>('.bubble');
  const snaps = { left: $<HTMLElement>('.snap.left'), right: $<HTMLElement>('.snap.right') };
  bubble.querySelector('img')!.src = browser.runtime.getURL('/icon/48.png' as any);

  // Resize handles: one on the inner edge when docked, all eight when floating.
  for (const edge of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const) {
    const handle = document.createElement('div');
    handle.className = `edge ${edge}`;
    handle.dataset.edge = edge;
    win.append(handle);
  }

  // The page must never see typing meant for the panel (or the page's own shortcuts would fire under it).
  for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());

  let layout: PanelLayout = normalizeLayout(undefined);
  let open = false;
  let destroyed = false;
  const view = () => ({ width: innerWidth, height: innerHeight });

  function render() {
    const v = view();
    const mode = layout.mode as Exclude<PanelMode, 'browser'>;
    const showWin = open && !layout.minimized;
    win.hidden = !showWin;
    bubble.hidden = !(open && layout.minimized);
    win.classList.remove('left', 'right', 'float');
    win.classList.add(mode);
    for (const button of shadow.querySelectorAll<HTMLElement>('[data-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    for (const handle of shadow.querySelectorAll<HTMLElement>('.edge')) {
      const edge = handle.dataset.edge as Edge;
      const inner = mode === 'left' ? 'e' : 'w';
      handle.style.display = mode === 'float' || edge === inner ? '' : 'none';
    }
    if (mode === 'float') {
      const r = fitFloat(layout.float, v);
      Object.assign(win.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, right: '', bottom: '' });
    } else {
      Object.assign(win.style, { left: '', top: '', width: `${dockWidth(layout, v)}px`, height: '', right: '' });
    }
    const side = bubbleSide(layout);
    Object.assign(bubble.style, {
      top: `${bubbleTop(layout, v)}px`,
      left: side === 'left' ? '10px' : '',
      right: side === 'right' ? '10px' : '',
    });
  }

  function applyTheme(colors: Record<string, string>) {
    for (const [name, value] of Object.entries(colors)) if (value) root.style.setProperty(name, value);
  }

  function setLayout(next: PanelLayout) {
    layout = next;
    if (layout.mode === 'browser') return destroy();
    render();
  }

  // ---- Dragging and resizing -----------------------------------------------------------------------------
  /** Pointer capture keeps the drag going even when the pointer crosses the frame or leaves the window. */
  function drag(
    event: PointerEvent,
    target: HTMLElement,
    onMove: (dx: number, dy: number, e: PointerEvent) => void,
    onEnd: (moved: boolean, e: PointerEvent) => void,
  ) {
    if (event.button !== 0) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    target.setPointerCapture(event.pointerId);
    win.classList.add('busy', 'dragging');
    const move = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      onMove(dx, dy, e);
    };
    const end = (e: PointerEvent) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      win.classList.remove('busy', 'dragging');
      onEnd(moved, e);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }

  bar.addEventListener('pointerdown', (event) => {
    if ((event.target as HTMLElement).closest('button')) return;
    const v = view();
    const startRect = layout.mode === 'float' ? fitFloat(layout.float, v) : undockedRect(layout, v);
    let snap: 'left' | 'right' | null = null;
    // Pulling a docked panel off its edge turns it into a floating one under the pointer.
    drag(
      event,
      bar,
      (dx, dy, e) => {
        if (layout.mode !== 'float') layout = { ...layout, mode: 'float' };
        layout.float = fitFloat({ ...startRect, x: startRect.x + dx, y: startRect.y + dy }, v);
        snap = snapTarget(e.clientX, v);
        snaps.left.classList.toggle('on', snap === 'left');
        snaps.right.classList.toggle('on', snap === 'right');
        render();
      },
      (moved) => {
        snaps.left.classList.remove('on');
        snaps.right.classList.remove('on');
        if (!moved) return;
        if (snap) void saveLayout({ mode: snap, minimized: false });
        else void saveLayout({ mode: 'float', float: layout.float });
      },
    );
  });

  win.addEventListener('pointerdown', (event) => {
    const handle = (event.target as HTMLElement).closest<HTMLElement>('.edge');
    if (!handle) return;
    const edge = handle.dataset.edge as Edge;
    const v = view();
    const start = layout.mode === 'float' ? fitFloat(layout.float, v) : null;
    const startWidth = dockWidth(layout, v);
    event.preventDefault();
    drag(
      event,
      handle,
      (dx, dy) => {
        if (start) layout.float = resizeFloat(start, edge, dx, dy, v);
        else {
          const grow = layout.mode === 'left' ? dx : -dx;
          layout.width = Math.min(MAX_DOCK_WIDTH, Math.max(MIN_DOCK_WIDTH, startWidth + grow));
        }
        render();
      },
      (moved) => {
        if (moved) void saveLayout(start ? { float: layout.float } : { width: layout.width });
      },
    );
  });

  bubble.addEventListener('pointerdown', (event) => {
    const v = view();
    const startY = bubbleTop(layout, v);
    drag(
      event,
      bubble,
      (_dx, dy, e) => {
        layout.bubble = {
          side: e.clientX < v.width / 2 ? 'left' : 'right',
          y: Math.min(1, Math.max(0, (startY + dy + BUBBLE_SIZE / 2) / v.height)),
        };
        // Follow the pointer sideways only as far as which edge it is closer to.
        render();
      },
      (moved) => {
        if (moved) void saveLayout({ bubble: layout.bubble });
        else void saveLayout({ minimized: false });
      },
    );
  });

  // ---- Buttons -------------------------------------------------------------------------------------------
  shadow.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('button');
    if (!button) return;
    const { mode, act } = button.dataset;
    if (mode) {
      const m = mode as PanelMode;
      void saveLayout(m === 'float' ? { mode: m, float: fitFloat(layout.mode === 'float' ? layout.float : undockedRect(layout, view()), view()) } : { mode: m });
    } else if (act === 'minimize') void saveLayout({ minimized: true });
    else if (act === 'close') destroy();
    else if (act === 'browser') void browser.runtime.sendMessage({ type: 'open-browser-panel' });
  });
  bar.addEventListener('dblclick', (event) => {
    if (!(event.target as HTMLElement).closest('button')) void saveLayout({ minimized: true });
  });

  // ---- Wiring --------------------------------------------------------------------------------------------
  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.data?.source !== 'sticker-kit') return;
    if (event.data.type === 'theme') applyTheme(event.data.colors ?? {});
  };
  const onStorage = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && LAYOUT_KEY in changes) setLayout(normalizeLayout(changes[LAYOUT_KEY].newValue));
  };
  const onResize = () => render();
  const onKey = (event: KeyboardEvent) => {
    // Escape from the title bar or bubble tucks the panel away.
    if (event.key === 'Escape' && open && !layout.minimized) void saveLayout({ minimized: true });
  };
  window.addEventListener('message', onMessage);
  window.addEventListener('resize', onResize);
  browser.storage.onChanged.addListener(onStorage as any);
  shadow.addEventListener('keydown', onKey as EventListener);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    open = false;
    window.removeEventListener('message', onMessage);
    window.removeEventListener('resize', onResize);
    browser.storage.onChanged.removeListener(onStorage as any);
    host.remove();
    globalThis.__stickerKitPanel = undefined;
  }

  async function show() {
    layout = await loadLayout();
    if (layout.mode === 'browser') {
      // Opened from a shortcut while set to the browser's panel: bring it back onto the page instead.
      layout = await saveLayout({ mode: 'right' });
    }
    if (!frame.src) frame.src = browser.runtime.getURL('/frame.html' as any);
    document.documentElement.append(host);
    open = true;
    render();
    win.classList.add('enter');
    requestAnimationFrame(() => requestAnimationFrame(() => win.classList.remove('enter')));
  }

  async function toggle() {
    if (!open) return show();
    if (layout.minimized) return void saveLayout({ minimized: false });
    destroy();
  }

  return { toggle, show };
}

export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main() {
    // Injected again by the toolbar button while the panel is up: that click means "toggle".
    if (globalThis.__stickerKitPanel) return globalThis.__stickerKitPanel.toggle();
    const panel = createPanel();
    globalThis.__stickerKitPanel = { toggle: () => void panel.toggle() };
    void panel.show();
  },
});

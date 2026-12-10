import { makeThumbnail } from '@stickerkit/app/thumbnail';
import { Library } from '@stickerkit/core';
import { LAYOUT_KEY, loadLayout, normalizeLayout, saveLayout, type PanelMode } from '../lib/panel-layout';
import { saveFromUrl, type SaveResult } from '../lib/save';

const MENU_ID = 'save-to-stickerkit';
const LAYOUT_MENU = 'layout:';
const LAYOUTS: { mode: PanelMode; title: string }[] = [
  { mode: 'left', title: 'Dock on the left' },
  { mode: 'right', title: 'Dock on the right' },
  { mode: 'float', title: 'Floating window' },
  { mode: 'browser', title: "Browser's side panel" },
];

export default defineBackground(() => {
  // Shares storage with the panel, which updates by itself when this adds a sticker.
  const lib = new Library({ makeThumbnail });
  const action = browser.action ?? browser.browserAction;

  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: MENU_ID, title: 'Save to Sticker Kit', contexts: ['image'] });
    // Right-click the toolbar button to choose where the panel goes.
    for (const { mode, title } of LAYOUTS) {
      browser.contextMenus.create({ id: LAYOUT_MENU + mode, title, type: 'radio', contexts: [import.meta.env.FIREFOX ? 'browser_action' : 'action'] as any });
    }
    void syncMenu();
  });

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (typeof info.menuItemId === 'string' && info.menuItemId.startsWith(LAYOUT_MENU)) {
      const mode = info.menuItemId.slice(LAYOUT_MENU.length) as PanelMode;
      await saveLayout(mode === 'browser' ? { mode } : { mode, minimized: false });
      if (tab) await show(tab);
      return;
    }
    if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
    await report(await saveFromUrl(lib, info.srcUrl));
  });

  // The toolbar button opens the panel where the person put it. In "browser" mode Chrome opens its own side panel
  // by itself (see syncMenu); otherwise this puts the panel on the page, or falls back to the browser's panel on
  // pages where an extension may not add anything (the new tab page, the store, settings).
  action.onClicked.addListener((tab) => void show(tab));

  browser.commands?.onCommand.addListener(async (command, tab) => {
    if (command === 'toggle-panel' && tab) await show(tab);
  });

  // The "browser's side panel" button in the page panel.
  browser.runtime.onMessage.addListener((message: any, sender) => {
    if (message?.type !== 'open-browser-panel') return;
    const tab = sender.tab;
    void saveLayout({ mode: 'browser' }).then(() => tab && openBrowserPanel(tab));
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && LAYOUT_KEY in changes) void syncMenu(normalizeLayout(changes[LAYOUT_KEY].newValue).mode);
  });
  void syncMenu();

  async function show(tab: { id?: number; windowId?: number }) {
    if (tab.id == null) return;
    const { mode } = await loadLayout();
    if (mode === 'browser') return openBrowserPanel(tab);
    try {
      const file = '/content-scripts/panel.js';
      // Firefox builds as Manifest 2, which has no scripting API.
      if (import.meta.env.FIREFOX) await (browser as any).tabs.executeScript(tab.id, { file });
      else await browser.scripting.executeScript({ target: { tabId: tab.id }, files: [file] });
    } catch {
      await openBrowserPanel(tab);
    }
  }

  async function openBrowserPanel(tab: { id?: number; windowId?: number }) {
    try {
      if (import.meta.env.FIREFOX) await (browser as any).sidebarAction.open();
      else await (browser as any).sidePanel.open({ tabId: tab.id });
    } catch {
      // Needs a recent click to work; the next click on the toolbar button will do it.
    }
  }

  /** Keeps the menu's tick and Chrome's click behaviour in step with the saved choice. */
  async function syncMenu(mode?: PanelMode) {
    mode ??= (await loadLayout()).mode;
    for (const l of LAYOUTS) {
      try {
        await browser.contextMenus.update(LAYOUT_MENU + l.mode, { checked: l.mode === mode });
      } catch {
        // Not created yet on the very first run; onInstalled calls this again.
      }
    }
    // With the browser's panel chosen, let Chrome open it straight from the click, which is the most reliable way.
    if (!import.meta.env.FIREFOX) {
      try {
        await (browser as any).sidePanel.setPanelBehavior({ openPanelOnActionClick: mode === 'browser' });
      } catch {}
    }
  }

  async function report({ ok, message }: SaveResult) {
    await action.setBadgeBackgroundColor({ color: ok ? '#bd0f6c' : '#b3261e' });
    await action.setBadgeText({ text: ok ? '✓' : '!' });
    await action.setTitle({ title: message });
    setTimeout(() => {
      void action.setBadgeText({ text: '' });
      void action.setTitle({ title: 'Open Sticker Kit' });
    }, 4000);
  }
});

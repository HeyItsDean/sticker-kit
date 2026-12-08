import { makeThumbnail } from '@stickerkit/app/thumbnail';
import { Library } from '@stickerkit/core';
import { saveFromUrl, type SaveResult } from '../lib/save';

const MENU_ID = 'save-to-stickerkit';

export default defineBackground(() => {
  // Shares storage with the side panel, which updates by itself when this adds a sticker.
  const lib = new Library({ makeThumbnail });

  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: MENU_ID, title: 'Save to Sticker Kit', contexts: ['image'] });
  });

  browser.contextMenus.onClicked.addListener(async (info) => {
    if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
    await report(await saveFromUrl(lib, info.srcUrl));
  });

  // The toolbar button opens the panel: a side panel in Chrome, a sidebar in Firefox.
  const action = browser.action ?? browser.browserAction;
  if (import.meta.env.FIREFOX) {
    action.onClicked.addListener(() => void (browser as any).sidebarAction.toggle());
  } else {
    void (browser as any).sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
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

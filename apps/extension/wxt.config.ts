import react from '@vitejs/plugin-react';
import { defineConfig } from 'wxt';

export default defineConfig({
  vite: () => ({ plugins: [react()] }),
  zip: { name: 'sticker-kit' },
  manifest: ({ browser }) => ({
    name: 'Sticker Kit',
    description: 'Your own sticker and GIF library, in the side panel.',
    permissions: ['contextMenus', 'clipboardWrite', 'unlimitedStorage', 'storage', ...(browser !== 'firefox' ? ['scripting'] : [])],
    // Needed so "Save to Sticker Kit" can download an image from whatever site it is on.
    host_permissions: ['<all_urls>'],
    action: { default_title: 'Open Sticker Kit' },
    // The panel is shown on web pages in a frame, which has to be allowed to load this page.
    web_accessible_resources: [
      { resources: ['frame.html'], matches: ['<all_urls>'], ...(browser !== 'firefox' && { use_dynamic_url: true }) },
    ],
    commands: { 'toggle-panel': { suggested_key: { default: 'Alt+Shift+S' }, description: 'Show or hide the Sticker Kit panel' } },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'stickerkit@heyitsdean.github.io',
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
});

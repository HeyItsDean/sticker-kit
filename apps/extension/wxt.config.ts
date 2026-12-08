import react from '@vitejs/plugin-react';
import { defineConfig } from 'wxt';

export default defineConfig({
  vite: () => ({ plugins: [react()] }),
  zip: { name: 'sticker-kit' },
  manifest: ({ browser }) => ({
    name: 'Sticker Kit',
    description: 'Your own sticker and GIF library, in the side panel.',
    permissions: ['contextMenus', 'clipboardWrite', 'unlimitedStorage'],
    // Needed so "Save to Sticker Kit" can download an image from whatever site it is on.
    host_permissions: ['<all_urls>'],
    action: { default_title: 'Open Sticker Kit' },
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

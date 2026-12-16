import { startDrag } from '@crabnebula/tauri-plugin-drag';
import { toPng, type Platform, type StickerFile } from '@stickerkit/app/platform';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { openUrl } from '@tauri-apps/plugin-opener';

// Native commands fail with a plain string; the screens expect an Error.
async function native<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
}

/** Writes the sticker to disk and returns [path, drag preview]. */
const stage = (file: StickerFile) =>
  native(
    invoke<[string, string]>('stage_file', file.bytes, {
      headers: { 'file-name': encodeURIComponent(file.fileName) },
    }),
  );

async function saveAs(fileName: string, bytes: Uint8Array): Promise<string | null> {
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1);
  const path = await native(
    save({ defaultPath: fileName, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] }),
  );
  if (!path) return null;
  await native(writeFile(path, bytes));
  return `Saved ${fileName}.`;
}

export const desktopPlatform: Platform = {
  id: 'desktop',
  // An image copy freezes an animation, so animations are copied as files.
  actions: (meta) => (meta.animated || meta.mime.startsWith('audio/') ? ['copyFile', 'save'] : ['copy', 'copyFile', 'save']),
  async run(action, file) {
    if (action === 'copy') {
      // Native, because the window's own clipboard API refuses images on some systems.
      const png = new Uint8Array(await (await toPng(file)).arrayBuffer());
      await native(invoke('copy_image', png));
      return 'Copied. Paste it where you want it.';
    }
    if (action === 'copyFile') {
      const [path] = await stage(file);
      await native(invoke('copy_file', { path }));
      return 'Copied the file. Paste it into your chat.';
    }
    return saveAs(file.fileName, file.bytes);
  },
  saveFile: (fileName, bytes) => saveAs(fileName, bytes),
  // Checks for new versions, then opens the release page. A silent install needs a signing key that doesn't exist yet.
  updates: { asset: null, open: (url) => native(openUrl(url)) },
  async startDrag(file) {
    const [path, icon] = await stage(file);
    return new Promise((resolve, reject) => {
      native(startDrag({ item: [path], icon }, ({ result }) => resolve(result === 'Dropped'))).catch(reject);
    });
  },
};

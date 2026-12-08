import { App as AndroidApp } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { Platform } from '@stickerkit/app/platform';

/** Files are handed to the native side in pieces, so a large backup never exists as one huge string. */
const PIECE = 768 * 1024;

function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Writes to the app's cache, the only place other apps are given access to. */
async function stage(fileName: string, bytes: Uint8Array): Promise<string> {
  const path = `outbox/${Date.now().toString(36)}/${fileName}`;
  const piece = (from: number) => base64(bytes.subarray(from, from + PIECE));
  const { uri } = await Filesystem.writeFile({ path, directory: Directory.Cache, data: piece(0), recursive: true });
  for (let from = PIECE; from < bytes.length; from += PIECE) {
    await Filesystem.appendFile({ path, directory: Directory.Cache, data: piece(from) });
  }
  return uri;
}

/** Opens the Android share sheet. Resolves false when the person closes it. */
async function shareFile(fileName: string, bytes: Uint8Array): Promise<boolean> {
  const uri = await stage(fileName, bytes);
  try {
    await Share.share({ files: [uri] });
    return true;
  } catch (error) {
    if (/cancell?ed/i.test((error as Error).message)) return false;
    throw error;
  }
}

/** Removes files left over from earlier shares. */
export function clearOutbox(): Promise<void> {
  // Rejects when nothing has been shared yet, which is fine.
  return Filesystem.rmdir({ path: 'outbox', directory: Directory.Cache, recursive: true }).catch(() => {});
}

let backHandler: (() => boolean) | null = null;
let listening = false;

export const androidPlatform: Platform = {
  id: 'android',
  actions: () => ['share'],

  async run(_action, file) {
    return (await shareFile(file.fileName, file.bytes)) ? 'Shared.' : null;
  },

  async saveFile(fileName, bytes) {
    return (await shareFile(fileName, bytes)) ? 'Handed over. Check it arrived where you sent it.' : null;
  },

  onBack(handler) {
    backHandler = handler;
    if (!listening) {
      listening = true;
      // Listening replaces Android's own back behaviour, so leaving the app is up to us.
      void AndroidApp.addListener('backButton', () => {
        if (!backHandler?.()) void AndroidApp.minimizeApp();
      });
    }
    return () => {
      if (backHandler === handler) backHandler = null;
    };
  },
};

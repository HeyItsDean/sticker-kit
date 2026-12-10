import { App as AndroidApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { Platform, PlatformWhatsApp, WhatsAppManifest } from '@stickerkit/app/platform';
import { watchIncoming } from './incoming';
import { androidBluetooth } from './bluetooth';
import { AppUpdate, FileClipboard, KeepAwake, ShareReceiver, WhatsAppStickers } from './native';
import { createAndroidUpdates } from './updater';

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

/** Where the native side leaves files that other apps have shared. */
const incomingSource = {
  takePending: () => ShareReceiver.takePending(),
  onShared: (listener: () => void) => ShareReceiver.addListener('shared', listener),
  async read(uri: string) {
    // Files in the app's own cache are served to the page under this address.
    const response = await fetch(Capacitor.convertFileSrc(uri));
    if (!response.ok) throw new Error(`Couldn’t read ${uri}`);
    return response.blob();
  },
  discard: (dir: string) => Filesystem.rmdir({ path: dir, directory: Directory.Cache, recursive: true }),
};

/** Sticker packs for WhatsApp. The images are small (under 100 KB each), so each goes across in one piece. */
const whatsapp: PlatformWhatsApp = {
  installed: async () => (await WhatsAppStickers.installed()).installed,
  list: async () => (await WhatsAppStickers.listPacks()).packs as WhatsAppManifest[],
  writeFile: (id, name, bytes) => WhatsAppStickers.writeFile({ id, name, data: base64(bytes) }),
  save: (manifest, keep) => WhatsAppStickers.savePack({ id: manifest.identifier, manifest, keep }),
  remove: (id) => WhatsAppStickers.removePack({ id }),
  add: (id, name) => WhatsAppStickers.addPack({ id, name }),
};

let backHandler: (() => boolean) | null = null;
let listening = false;

export const androidPlatform: Platform = {
  id: 'android',
  // Copying a file works for GIFs too, which the web clipboard cannot hold.
  actions: () => ['share', 'copyFile'],

  async run(action, file) {
    if (action === 'copyFile') {
      await FileClipboard.copyFile({ uri: await stage(file.fileName, file.bytes), label: file.name });
      return 'Copied. Paste it where you want it.';
    }
    return (await shareFile(file.fileName, file.bytes)) ? 'Shared.' : null;
  },

  async saveFile(fileName, bytes) {
    return (await shareFile(fileName, bytes)) ? 'Handed over. Check it arrived where you sent it.' : null;
  },

  onIncoming: (handler) => watchIncoming(incomingSource, handler),

  updates: createAndroidUpdates(AppUpdate),

  whatsapp,

  bluetooth: androidBluetooth,

  keepAwake: (on) => KeepAwake.set({ on }),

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

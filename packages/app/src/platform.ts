// Everything the shared screens need from the device goes through `Platform`.
// Each app under apps/ supplies one; nothing else differs between them.
import type { Mime } from '@stickerkit/core';
import type { BleAdapter } from './sync/ble';
import type { UpdateAsset, UpdateInfo } from './update';

/** Whether a shared video carries sound. Android keeps those as video stickers. */
export { inspectVideo } from '@stickerkit/core';

export type SendAction = 'copy' | 'copyFile' | 'share' | 'save';

export interface FileMeta {
  name: string;
  mime: Mime;
  animated: boolean;
}

export interface StickerFile extends FileMeta {
  /** Safe to use as a file name, with extension. */
  fileName: string;
  bytes: Uint8Array;
}

export interface IncomingProblem {
  name: string;
  reason: string;
}

/** How an install gets newer versions of itself. Left out where the app updates without help, as the web app does. */
export interface PlatformUpdates {
  /** Name of this platform's file in a release, or null when the person downloads it by hand. */
  asset: string | null;
  /** Downloads the file and starts installing it. Resolves with a short message, or null if the person backed out. */
  install?(update: UpdateInfo, asset: UpdateAsset, onProgress: (fraction: number | null) => void): Promise<string | null>;
  /** Stops a download in progress. */
  cancel?(): Promise<void>;
  /** Opens a web page in the person's own browser. */
  open(url: string): Promise<void>;
}

/** One sticker pack as stored for WhatsApp. */
export interface WhatsAppManifest {
  identifier: string;
  name: string;
  publisher: string;
  /** File name of the pack's small icon. */
  tray: string;
  /** Changes whenever the images change, which is how WhatsApp knows to fetch them again. */
  version: string;
  /** Fingerprint of what the pack was made from, so the app can tell when a collection has moved on. */
  stamp: string;
  collectionId: string;
  stickers: { file: string; emojis: string[] }[];
}

export type WhatsAppResult = 'added' | 'cancelled' | 'not-installed' | 'error';

/** Sticker packs for WhatsApp. Only where the device can offer them. */
export interface PlatformWhatsApp {
  installed(): Promise<boolean>;
  list(): Promise<WhatsAppManifest[]>;
  writeFile(id: string, name: string, bytes: Uint8Array): Promise<void>;
  /** Stores the pack's description and removes images not named in `keep`. */
  save(manifest: WhatsAppManifest, keep: string[]): Promise<void>;
  remove(id: string): Promise<void>;
  /** Asks WhatsApp to add or update the pack. WhatsApp asks the person to confirm. */
  add(id: string, name: string): Promise<{ status: WhatsAppResult; error?: string }>;
}

export interface Platform {
  /** Bluetooth sync, where the app can do more than the browser's own Web Bluetooth (the Android app can wait to be found). */
  bluetooth?: BleAdapter;
  /** Keeps the device from sleeping while a transfer runs. Left out where the browser's Wake Lock is enough. */
  keepAwake?(on: boolean): Promise<void>;
  id: 'web' | 'extension' | 'desktop' | 'android';
  /** Ways to send this sticker, best first. */
  actions(meta: FileMeta): SendAction[];
  /** Resolves with a short confirmation, or null if the person cancelled. */
  run(action: SendAction, file: StickerFile): Promise<string | null>;
  /** Saves a file the person asked for, such as a backup. */
  saveFile(fileName: string, bytes: Uint8Array, mime: string): Promise<string | null>;
  /** Native drag-out, where the browser's own drag is not enough. Resolves true if dropped somewhere. */
  startDrag?(file: StickerFile): Promise<boolean>;
  /** Hardware back button. The handler returns true if it used the press. */
  onBack?(handler: () => boolean): () => void;
  /**
   * Files other apps send into this one, and any that could not be taken. Files already waiting are delivered
   * at once. Returns a way to stop listening.
   */
  onIncoming?(handler: (files: File[], skipped: IncomingProblem[]) => void): () => void;
  updates?: PlatformUpdates;
  whatsapp?: PlatformWhatsApp;
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

export function safeFileName(name: string, ext: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[ .]+|[ .]+$/g, '');
  let base = Array.from(cleaned).slice(0, 60).join('').trim() || 'sticker';
  if (RESERVED.test(base)) base += ' sticker';
  return `${base}.${ext}`;
}

export function webActions(meta: FileMeta, device: { canShare: boolean; touch: boolean }): SendAction[] {
  const actions: SendAction[] = [];
  // Browsers can only put a still PNG on the clipboard.
  if (!meta.animated && !meta.mime.startsWith('audio/')) actions.push('copy');
  if (device.canShare) {
    if (device.touch) actions.unshift('share');
    else actions.push('share');
  }
  actions.push('save');
  return actions;
}

export const toBlob = (bytes: Uint8Array, type: string): Blob =>
  new Blob([bytes as Uint8Array<ArrayBuffer>], { type });

export async function toPng(file: StickerFile): Promise<Blob> {
  if (file.mime === 'image/png') return toBlob(file.bytes, file.mime);
  const bitmap = await createImageBitmap(toBlob(file.bytes, file.mime));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}

export const ACTION_LABELS: Record<SendAction, string> = {
  copy: 'Copy image',
  copyFile: 'Copy file',
  share: 'Share',
  save: 'Save file',
};

/** What to tell someone when sending failed, with a way round it where there is one. */
export function failureMessage(action: SendAction, error: unknown, available: SendAction[]): string {
  const hint = action !== 'save' && available.includes('save') ? ' Try “Save file”.' : '';
  return `Couldn’t ${ACTION_LABELS[action].toLowerCase()}: ${reason(error)}.${hint}`;
}

/** An error's message without its final full stop, for use inside a longer sentence. */
export function reason(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return message.replace(/[.\s]+$/, '') || 'something went wrong';
}

export async function copyImage(file: StickerFile): Promise<string> {
  // The promise is handed over unresolved so the copy still counts as part of the click.
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(file) })]);
  return 'Copied. Paste it where you want it.';
}

export function downloadFile(fileName: string, bytes: Uint8Array, mime: string): string {
  const url = URL.createObjectURL(toBlob(bytes, mime));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return `Saved ${fileName} to your downloads.`;
}

async function shareFile(file: StickerFile): Promise<string | null> {
  const shared = new File([file.bytes as Uint8Array<ArrayBuffer>], file.fileName, { type: file.mime });
  try {
    await navigator.share({ files: [shared] });
    return 'Shared.';
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null;
    throw error;
  }
}

function canShareImages(): boolean {
  const probe = new File([new Uint8Array(1)], 'a.png', { type: 'image/png' });
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [probe] });
}

export interface WebPlatformOptions {
  /** An extension its browser's store keeps current, so it has no update check of its own. */
  storeManaged?: boolean;
}

export function createWebPlatform(id: Platform['id'] = 'web', options: WebPlatformOptions = {}): Platform {
  return {
    id,
    actions: (meta) =>
      webActions(meta, {
        canShare: id !== 'extension' && canShareImages(),
        touch: matchMedia('(pointer: coarse)').matches,
      }),
    async run(action, file) {
      if (action === 'copy') return copyImage(file);
      if (action === 'share') return shareFile(file);
      return downloadFile(file.fileName, file.bytes, file.mime);
    },
    saveFile: async (fileName, bytes, mime) => downloadFile(fileName, bytes, mime),
    // A web page updates itself, and so does an extension from a store. One loaded from a folder or a zip does not,
    // so it can only point to the new version.
    ...(id === 'extension' && !options.storeManaged && {
      updates: {
        asset: null,
        open: async (url: string) => void window.open(url, '_blank', 'noopener'),
      },
    }),
  };
}

// The plugins written for this app (see apps/android/android/app/src/main/java). They exist only inside the Android app.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface IncomingBatch {
  /** Folder in the app's cache holding this batch's copies. */
  dir: string;
  files: { name?: string; mime: string; uri: string }[];
  skipped: { name: string; reason: string }[];
}

export interface ShareReceiverPlugin {
  /** Files other apps shared since the last call. */
  takePending(): Promise<{ batches: IncomingBatch[] }>;
  addListener(event: 'shared', listener: () => void): Promise<PluginListenerHandle>;
}

export interface AppUpdatePlugin {
  canInstall(): Promise<{ allowed: boolean }>;
  openInstallSettings(): Promise<void>;
  openUrl(options: { url: string }): Promise<void>;
  download(options: { url: string; sha256?: string }): Promise<{ path: string }>;
  install(options: { path: string }): Promise<void>;
  cancel(): Promise<void>;
  addListener(
    event: 'progress',
    listener: (progress: { received: number; total: number }) => void,
  ): Promise<PluginListenerHandle>;
}

export interface WhatsAppStickersPlugin {
  installed(): Promise<{ installed: boolean }>;
  listPacks(): Promise<{ packs: unknown[] }>;
  writeFile(options: { id: string; name: string; data: string }): Promise<void>;
  savePack(options: { id: string; manifest: unknown; keep: string[] }): Promise<void>;
  removePack(options: { id: string }): Promise<void>;
  addPack(options: { id: string; name: string }): Promise<{ status: 'added' | 'cancelled' | 'not-installed' | 'error'; error?: string }>;
}

export interface FileClipboardPlugin {
  /** Puts a file the app staged in its outbox on the clipboard, for pasting into another app. */
  copyFile(options: { uri: string; label?: string }): Promise<void>;
}

export interface KeepAwakePlugin {
  set(options: { on: boolean }): Promise<void>;
}

/** Bluetooth Low Energy packets, for syncing when the internet route cannot connect (see sync/ble.ts in the app). */
export interface StickerBlePlugin {
  capabilities(): Promise<{ supported: boolean; enabled: boolean }>;
  /** Waits to be found by another device. Resolves when one has connected. */
  host(options?: { tag?: string }): Promise<{ maxPacket: number }>;
  /** Looks for a device that is waiting. Resolves when connected. */
  join(options?: { tag?: string }): Promise<{ maxPacket: number }>;
  /** One packet, base64. Resolves when it has gone out. */
  write(options: { value: string }): Promise<void>;
  close(): Promise<void>;
  addListener(event: 'packet', listener: (event: { value: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'closed', listener: () => void): Promise<PluginListenerHandle>;
  /** Where connection setup has got to, for the log. */
  addListener(event: 'stage', listener: (event: { text: string }) => void): Promise<PluginListenerHandle>;
}

export const ShareReceiver = registerPlugin<ShareReceiverPlugin>('ShareReceiver');
export const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');
export const WhatsAppStickers = registerPlugin<WhatsAppStickersPlugin>('WhatsAppStickers');
export const FileClipboard = registerPlugin<FileClipboardPlugin>('FileClipboard');
export const KeepAwake = registerPlugin<KeepAwakePlugin>('KeepAwake');
export const StickerBle = registerPlugin<StickerBlePlugin>('StickerBle');

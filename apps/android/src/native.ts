// The two plugins written for this app (see apps/android/android/app/src/main/java). They exist only inside the Android app.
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

export const ShareReceiver = registerPlugin<ShareReceiverPlugin>('ShareReceiver');
export const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');

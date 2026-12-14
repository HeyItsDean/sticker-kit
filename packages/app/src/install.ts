// Installing the web app to the home screen or desktop, and keeping its library from being cleared.
import { useCallback, useEffect, useState } from 'react';

/** Chrome and Edge hand over this event when the page can be installed. Safari and Firefox never do. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallKind = 'prompt' | 'ios' | 'ipados-mac' | 'manual';

/** True when the page was opened from an installed copy (home screen icon or desktop window). */
export function isInstalled(win: Pick<Window, 'matchMedia'> & { navigator: Navigator & { standalone?: boolean } } = window): boolean {
  return win.navigator.standalone === true || win.matchMedia?.('(display-mode: standalone)').matches === true;
}

/** Which instructions fit this browser. iPhones and iPads give no install button: the person has to use Share. */
export function installKind(ua: string, touchPoints: number, hasPrompt: boolean): InstallKind {
  if (hasPrompt) return 'prompt';
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  // iPadOS asks for the desktop site by default and reports itself as a Mac with a touch screen.
  if (/Macintosh/.test(ua) && touchPoints > 1) return 'ios';
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium/.test(ua)) return 'ipados-mac';
  return 'manual';
}

export interface PwaInstall {
  /** Already running as an installed app, or not a browser page at all. */
  installed: boolean;
  kind: InstallKind;
  /** Shows the browser's own install box. Only where kind is 'prompt'. */
  install(): Promise<void>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    listeners.forEach((listener) => listener());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((listener) => listener());
  });
}

export function usePwaInstall(): PwaInstall {
  const [, tick] = useState(0);
  useEffect(() => {
    const listener = () => tick((n) => n + 1);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
  const install = useCallback(async () => {
    const event = deferred;
    if (!event) return;
    await event.prompt();
    await event.userChoice;
    deferred = null;
    listeners.forEach((listener) => listener());
  }, []);
  return { installed: isInstalled(), kind: installKind(navigator.userAgent, navigator.maxTouchPoints, deferred !== null), install };
}

export interface StorageStatus {
  /** The browser promised not to clear the library when space runs low or the app goes unused. */
  persisted: boolean;
  usage?: number;
  quota?: number;
}

/** Asks for storage that is kept. Safe to call every launch: browsers answer from what they already decided. */
export async function requestPersistence(storage: StorageManager | undefined = navigator.storage): Promise<boolean> {
  try {
    if (!storage?.persist) return false;
    if (await storage.persisted?.()) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

export async function storageStatus(storage: StorageManager | undefined = navigator.storage): Promise<StorageStatus> {
  try {
    const [persisted, estimate] = await Promise.all([storage?.persisted?.() ?? false, storage?.estimate?.() ?? {}]);
    return { persisted, usage: estimate.usage, quota: estimate.quota };
  } catch {
    return { persisted: false };
  }
}

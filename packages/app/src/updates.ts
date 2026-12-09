// The update check as the screens use it: when to check, what was found, and how to install it.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Platform } from './platform';
import { assetNamed, fetchLatestRelease, isNewer, type UpdateInfo } from './update';
import { APP_VERSION } from './version';

const STORAGE_KEY = 'stickerkit.updates';
const DAY = 24 * 60 * 60 * 1000;

export interface UpdateSettings {
  /** Look for a newer version now and then. Turning it off stops every request. */
  auto: boolean;
  checkedAt: number;
  /** Version the person chose not to be reminded about. */
  dismissed: string;
}

export const DEFAULT_SETTINGS: UpdateSettings = { auto: true, checkedAt: 0, dismissed: '' };

export function readSettings(store: Pick<Storage, 'getItem'> | undefined): UpdateSettings {
  try {
    const stored = JSON.parse(store?.getItem(STORAGE_KEY) ?? '{}') as Partial<UpdateSettings>;
    return {
      auto: stored.auto !== false,
      checkedAt: typeof stored.checkedAt === 'number' ? stored.checkedAt : 0,
      dismissed: typeof stored.dismissed === 'string' ? stored.dismissed : '',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function writeSettings(settings: UpdateSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be blocked. The choice then lasts until the window closes.
  }
}

/** At most one automatic check a day. A clock set into the past counts as due. */
export function checkIsDue(settings: UpdateSettings, now: number): boolean {
  return settings.auto && (settings.checkedAt > now || now - settings.checkedAt >= DAY);
}

export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current' }
  | { status: 'available'; update: UpdateInfo }
  | { status: 'installing'; update: UpdateInfo; progress: number | null }
  | { status: 'error'; message: string; update?: UpdateInfo };

export interface Updates {
  version: string;
  /** False where the app looks after itself, as the web app does. */
  supported: boolean;
  settings: UpdateSettings;
  state: UpdateState;
  /** The newer version to tell the person about, unless they have already waved it off. */
  pending?: UpdateInfo;
  /** True when the platform can install the new version itself. */
  canInstall: boolean;
  check(): void;
  install(): Promise<string | null>;
  /** Stops a download in progress. Undefined where the platform cannot. */
  cancel?: () => void;
  setAuto(on: boolean): void;
  dismiss(): void;
  open(url: string): Promise<void>;
}

export function useUpdates(platform: Platform): Updates {
  const support = platform.updates;
  const [settings, setSettings] = useState(() => readSettings(globalThis.localStorage));
  const [state, setState] = useState<UpdateState>({ status: 'idle' });
  const settingsRef = useRef(settings);
  const running = useRef<AbortController | null>(null);

  const change = useCallback((patch: Partial<UpdateSettings>) => {
    settingsRef.current = { ...settingsRef.current, ...patch };
    setSettings(settingsRef.current);
    writeSettings(settingsRef.current);
  }, []);

  const run = useCallback(
    async (quiet: boolean) => {
      running.current?.abort();
      const controller = new AbortController();
      running.current = controller;
      setState((was) => (quiet && was.status !== 'idle' ? was : { status: 'checking' }));
      try {
        const latest = await fetchLatestRelease(undefined, controller.signal);
        if (controller.signal.aborted) return;
        change({ checkedAt: Date.now() });
        setState(latest && isNewer(latest.version, APP_VERSION) ? { status: 'available', update: latest } : { status: 'current' });
      } catch (error) {
        if (controller.signal.aborted) return;
        // A background check that fails is not worth interrupting anyone for.
        setState(quiet ? { status: 'idle' } : { status: 'error', message: (error as Error).message });
      }
    },
    [change],
  );

  useEffect(() => {
    if (!support || !checkIsDue(settingsRef.current, Date.now())) return;
    // Waits a moment so the library gets the first go at the network and the disk.
    const timer = setTimeout(() => void run(true), 4000);
    return () => clearTimeout(timer);
  }, [support, run]);

  useEffect(() => () => running.current?.abort(), []);

  const update = 'update' in state ? state.update : undefined;
  const asset = update && support ? assetNamed(update, support.asset) : undefined;
  const canInstall = Boolean(support?.install && asset);

  return {
    version: APP_VERSION,
    supported: Boolean(support),
    settings,
    state,
    pending: state.status === 'available' && state.update.version !== settings.dismissed ? state.update : undefined,
    canInstall,
    check: () => void run(false),
    cancel: support?.cancel ? () => void support.cancel!() : undefined,
    setAuto: (on) => change({ auto: on }),
    dismiss: () => update && change({ dismissed: update.version }),
    open: (url) => (support ? support.open(url) : Promise.resolve()),
    async install() {
      if (!update || !asset || !support?.install) return null;
      setState({ status: 'installing', update, progress: null });
      try {
        const message = await support.install(update, asset, (progress) =>
          setState({ status: 'installing', update, progress }),
        );
        setState({ status: 'available', update });
        return message;
      } catch (error) {
        // Backing out is not a failure.
        if ((error as { code?: string }).code === 'CANCELLED') setState({ status: 'available', update });
        else setState({ status: 'error', message: (error as Error).message, update });
        return null;
      }
    },
  };
}

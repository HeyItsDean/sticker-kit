// Keeps the screen (and, on Android, the radio) awake while a transfer runs. A phone that dozes off in the middle of
// a sync drops the connection, which is the most common reason for a transfer to fail.

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

export interface AwakeSource {
  /** The platform's own way, where it has one (the Android app). */
  native?: (on: boolean) => Promise<void>;
}

/** Starts staying awake. Returns a function that lets the device sleep again. Never throws: it is a nicety. */
export function keepAwake({ native }: AwakeSource = {}, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): () => void {
  let on = true;
  let sentinel: WakeLockSentinelLike | null = null;

  const acquire = async () => {
    const wakeLock = (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock);
    if (!on || !wakeLock || doc?.visibilityState === 'hidden') return;
    try {
      sentinel = await wakeLock.request('screen');
      sentinel.addEventListener('release', () => (sentinel = null));
    } catch {
      // Refused (low battery saver mode, for one). Syncing carries on without it.
    }
  };

  void native?.(true).catch(() => undefined);
  void acquire();
  // The browser drops the lock whenever the page is hidden, so it is asked for again on return.
  const back = () => {
    if (doc?.visibilityState === 'visible' && !sentinel) void acquire();
  };
  doc?.addEventListener('visibilitychange', back);

  return () => {
    on = false;
    doc?.removeEventListener('visibilitychange', back);
    void sentinel?.release().catch(() => undefined);
    sentinel = null;
    void native?.(false).catch(() => undefined);
  };
}

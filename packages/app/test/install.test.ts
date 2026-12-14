import { describe, expect, it } from 'vitest';
import { installKind, isInstalled, requestPersistence, storageStatus } from '../src/install';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36';

describe('installKind', () => {
  it('uses the browser prompt when there is one', () => expect(installKind(MAC_CHROME, 0, true)).toBe('prompt'));
  it('points iPhones at Share', () => expect(installKind(IPHONE, 5, false)).toBe('ios'));
  it('spots an iPad posing as a Mac', () => expect(installKind(MAC_SAFARI, 5, false)).toBe('ios'));
  it('points desktop Safari at Add to Dock', () => expect(installKind(MAC_SAFARI, 0, false)).toBe('ipados-mac'));
  it('falls back to the browser menu', () => expect(installKind(MAC_CHROME, 0, false)).toBe('manual'));
});

describe('isInstalled', () => {
  const win = (standalone: boolean | undefined, matches: boolean) => ({ navigator: { standalone } as never, matchMedia: () => ({ matches }) as MediaQueryList });
  it('knows iOS home screen copies', () => expect(isInstalled(win(true, false))).toBe(true));
  it('knows standalone windows', () => expect(isInstalled(win(undefined, true))).toBe(true));
  it('knows a plain tab', () => expect(isInstalled(win(undefined, false))).toBe(false));
});

describe('storage', () => {
  it('does not ask again once persisted', async () => {
    let asked = false;
    const store = { persisted: async () => true, persist: async () => ((asked = true), true) } as unknown as StorageManager;
    expect(await requestPersistence(store)).toBe(true);
    expect(asked).toBe(false);
  });
  it('reports a refusal and a missing API', async () => {
    expect(await requestPersistence({ persisted: async () => false, persist: async () => false } as unknown as StorageManager)).toBe(false);
    expect(await requestPersistence(undefined)).toBe(false);
    expect(await storageStatus(undefined)).toEqual({ persisted: false });
  });
});

describe('install banner dismissal', () => {
  it('remembers being waved off', async () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const { wasInstallDismissed, dismissInstall } = await import('../src/install');
    expect(wasInstallDismissed()).toBe(false);
    dismissInstall();
    expect(wasInstallDismissed()).toBe(true);
  });
});

import { describe, expect, test, vi } from 'vitest';
import { ANDROID_ASSET, createAndroidUpdates } from '../src/updater';

const update = { version: '0.2.0', notes: '', pageUrl: 'https://github.com/HeyItsDean/sticker-kit/releases/tag/v0.2.0', assets: [] };
const asset = { name: ANDROID_ASSET, url: 'https://github.com/HeyItsDean/sticker-kit/releases/download/v0.2.0/a.apk', size: 10, sha256: 'ab'.repeat(32) };

function plugin(overrides: Record<string, unknown> = {}) {
  const remove = vi.fn(async () => {});
  let progress: (p: { received: number; total: number }) => void = () => {};
  const made = {
    canInstall: vi.fn(async () => ({ allowed: true })),
    openInstallSettings: vi.fn(async () => {}),
    openUrl: vi.fn(async () => {}),
    download: vi.fn(async () => {
      progress({ received: 5, total: 10 });
      progress({ received: 10, total: 10 });
      return { path: '/cache/updates/sticker-kit.apk' };
    }),
    install: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    addListener: vi.fn(async (_event: string, listener: typeof progress) => {
      progress = listener;
      return { remove };
    }),
    ...overrides,
  };
  return { made, remove };
}

describe('Android updates', () => {
  test('uses the signed build, never the test build', () => {
    expect(createAndroidUpdates(plugin().made).asset).toBe('sticker-kit-android.apk');
  });

  test('downloads, reports progress, checks the file against GitHub’s digest, then starts the installer', async () => {
    const { made, remove } = plugin();
    const progress = vi.fn();
    const message = await createAndroidUpdates(made).install!(update, asset, progress);

    expect(made.download).toHaveBeenCalledWith({ url: asset.url, sha256: asset.sha256 });
    expect(progress.mock.calls.map(([p]) => p)).toEqual([0.5, 1]);
    expect(made.install).toHaveBeenCalledWith({ path: '/cache/updates/sticker-kit.apk' });
    expect(message).toMatch(/confirm/);
    expect(remove).toHaveBeenCalled();
  });

  test('works without a digest and with an unknown size', async () => {
    const { made } = plugin({
      download: vi.fn(async () => ({ path: '/p' })),
      addListener: vi.fn(async (_e: string, listener: (p: { received: number; total: number }) => void) => {
        listener({ received: 3, total: -1 });
        return { remove: async () => {} };
      }),
    });
    const progress = vi.fn();
    await createAndroidUpdates(made).install!(update, { ...asset, sha256: undefined }, progress);
    expect(made.download).toHaveBeenCalledWith({ url: asset.url });
    expect(progress).toHaveBeenCalledWith(null);
  });

  test('sends the person to Settings first when Android has not allowed installs, and downloads nothing', async () => {
    const { made } = plugin({ canInstall: vi.fn(async () => ({ allowed: false })) });
    const message = await createAndroidUpdates(made).install!(update, asset, vi.fn());
    expect(made.openInstallSettings).toHaveBeenCalledTimes(1);
    expect(made.download).not.toHaveBeenCalled();
    expect(message).toMatch(/Settings|source/i);
  });

  test('stops watching progress and passes the error on when the download fails', async () => {
    const { made, remove } = plugin({
      download: vi.fn(async () => {
        throw new Error('The download doesn’t match what GitHub published. Try again.');
      }),
    });
    await expect(createAndroidUpdates(made).install!(update, asset, vi.fn())).rejects.toThrow(/doesn’t match/);
    expect(made.install).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });

  test('opens pages and cancels through the plugin', async () => {
    const { made } = plugin();
    const updates = createAndroidUpdates(made);
    await updates.open('https://github.com/HeyItsDean/sticker-kit/releases');
    await updates.cancel!();
    expect(made.openUrl).toHaveBeenCalledWith({ url: 'https://github.com/HeyItsDean/sticker-kit/releases' });
    expect(made.cancel).toHaveBeenCalled();
  });
});

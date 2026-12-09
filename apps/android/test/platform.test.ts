import { beforeEach, describe, expect, test, vi } from 'vitest';

const share = vi.fn();
const writeFile = vi.fn();
const appendFile = vi.fn();
const rmdir = vi.fn();
const addListener = vi.fn();
const minimizeApp = vi.fn();
const copyFile = vi.fn();
// The native plugins only exist inside the Android app.
vi.mock('@capacitor/share', () => ({ Share: { share } }));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Cache: 'CACHE' }, Filesystem: { writeFile, appendFile, rmdir } }));
vi.mock('@capacitor/app', () => ({ App: { addListener, minimizeApp } }));
vi.mock('../src/native', () => ({
  AppUpdate: {},
  ShareReceiver: {},
  WhatsAppStickers: {},
  FileClipboard: { copyFile },
}));

const gif = {
  name: 'Party 😂',
  fileName: 'Party 😂.gif',
  mime: 'image/gif',
  animated: true,
  bytes: new Uint8Array([71, 73, 70]),
} as const;

/** Rebuilds what ended up in the file from the base64 pieces sent to the plugin. */
const written = () =>
  Buffer.concat(
    [...writeFile.mock.calls, ...appendFile.mock.calls].map(([options]) => Buffer.from(options.data, 'base64')),
  );

const load = async () => (await import('../src/platform')).androidPlatform;

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  writeFile.mockImplementation(async ({ path }) => ({ uri: `file:///cache/${path}` }));
  share.mockResolvedValue({});
  rmdir.mockResolvedValue(undefined);
});

describe('androidPlatform', () => {
  test('can share and copy both pictures and GIFs', async () => {
    const platform = await load();
    expect(platform.actions(gif)).toEqual(['share', 'copyFile']);
    expect(platform.actions({ ...gif, animated: false })).toEqual(['share', 'copyFile']);
  });

  // The web clipboard cannot hold a GIF, so it goes as a staged file other apps may read.
  test('copies the real file to the clipboard', async () => {
    copyFile.mockResolvedValue(undefined);
    const platform = await load();
    const message = await platform.run('copyFile', gif);
    const { path } = writeFile.mock.calls[0][0];
    expect([...written()]).toEqual([71, 73, 70]);
    expect(copyFile).toHaveBeenCalledWith({ uri: `file:///cache/${path}`, label: 'Party 😂' });
    expect(share).not.toHaveBeenCalled();
    expect(message).toMatch(/^Copied/);
  });

  test('shares the real file, so animations keep moving', async () => {
    const platform = await load();
    const message = await platform.run('share', gif);
    const { path, directory } = writeFile.mock.calls[0][0];
    expect(directory).toBe('CACHE');
    expect(path).toMatch(/^outbox\/[^/]+\/Party 😂\.gif$/);
    expect([...written()]).toEqual([71, 73, 70]);
    expect(share).toHaveBeenCalledWith({ files: [`file:///cache/${path}`] });
    expect(message).toBe('Shared.');
  });

  // A large backup sent as one base64 string would run the app out of memory.
  test('writes large files in pieces', async () => {
    const platform = await load();
    const bytes = Uint8Array.from({ length: 2_000_000 }, (_, i) => i % 251);
    await platform.saveFile('backup.zip', bytes, 'application/zip');
    expect(appendFile.mock.calls.length).toBeGreaterThan(1);
    expect(written().equals(Buffer.from(bytes))).toBe(true);
    expect(share).toHaveBeenCalled();
  });

  test('says nothing when the share sheet is dismissed', async () => {
    const platform = await load();
    share.mockRejectedValue(new Error('Share canceled'));
    expect(await platform.run('share', gif)).toBeNull();
    expect(await platform.saveFile('b.zip', gif.bytes, 'application/zip')).toBeNull();
  });

  test('reports a real sharing failure', async () => {
    const platform = await load();
    share.mockRejectedValue(new Error('No apps can take this'));
    await expect(platform.run('share', gif)).rejects.toThrow('No apps can take this');
  });

  test('back closes the open panel, and only leaves the app when nothing is open', async () => {
    const platform = await load();
    let press = () => {};
    addListener.mockImplementation(async (_event, listener) => {
      press = listener;
      return { remove: vi.fn() };
    });
    const first = vi.fn(() => true);
    const stopFirst = platform.onBack!(first);
    const second = vi.fn(() => false);
    stopFirst();
    platform.onBack!(second);
    press();
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalled();
    expect(minimizeApp).toHaveBeenCalledTimes(1);
  });
});

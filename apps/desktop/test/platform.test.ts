import { beforeEach, describe, expect, test, vi } from 'vitest';

const invoke = vi.fn();
const save = vi.fn();
const writeFile = vi.fn();
const startDrag = vi.fn();
// The Tauri bridge only exists inside the desktop window.
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile }));
vi.mock('@crabnebula/tauri-plugin-drag', () => ({ startDrag }));

const { desktopPlatform } = await import('../src/platform');

const gif = {
  name: 'Party 😂',
  fileName: 'Party 😂.gif',
  mime: 'image/gif',
  animated: true,
  bytes: new Uint8Array([71, 73, 70]),
} as const;

beforeEach(() => {
  vi.resetAllMocks();
  invoke.mockImplementation(async (command: string) =>
    command === 'stage_file' ? ['/cache/outbox/1/Party.gif', '/cache/outbox/drag-icon.png'] : undefined,
  );
});

describe('desktopPlatform', () => {
  test('puts copy-as-file first for animations, so they keep moving', () => {
    expect(desktopPlatform.actions(gif)).toEqual(['copyFile', 'save']);
    expect(desktopPlatform.actions({ ...gif, animated: false })).toEqual(['copy', 'copyFile', 'save']);
  });

  test('copies a file by writing it out first, with a header-safe name', async () => {
    const message = await desktopPlatform.run('copyFile', gif);
    expect(invoke).toHaveBeenNthCalledWith(1, 'stage_file', gif.bytes, {
      headers: { 'file-name': 'Party%20%F0%9F%98%82.gif' },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, 'copy_file', { path: '/cache/outbox/1/Party.gif' });
    expect(message).toContain('Copied the file');
  });

  // The window's own clipboard API refuses images on some systems.
  test('copies a still image through the native clipboard', async () => {
    const png = { ...gif, mime: 'image/png', animated: false, bytes: new Uint8Array([1, 2, 3]) } as const;
    const message = await desktopPlatform.run('copy', png);
    expect(invoke).toHaveBeenCalledWith('copy_image', png.bytes);
    expect(message).toContain('Copied');
  });

  test('turns native error strings into errors with a message', async () => {
    invoke.mockRejectedValue('clipboard unavailable');
    await expect(desktopPlatform.run('copyFile', gif)).rejects.toThrow('clipboard unavailable');
  });

  test('saves where the person chooses, and does nothing if they cancel', async () => {
    save.mockResolvedValueOnce('/home/me/out.gif').mockResolvedValueOnce(null);
    expect(await desktopPlatform.run('save', gif)).toContain('Saved');
    expect(writeFile).toHaveBeenCalledWith('/home/me/out.gif', gif.bytes);
    expect(await desktopPlatform.run('save', gif)).toBeNull();
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['Dropped', true],
    ['Cancelled', false],
  ])('reports a drag that ended %s', async (result, dropped) => {
    startDrag.mockImplementation(async (_options, done) => done({ result }));
    expect(await desktopPlatform.startDrag!(gif)).toBe(dropped);
    expect(startDrag.mock.calls[0][0]).toEqual({
      item: ['/cache/outbox/1/Party.gif'],
      icon: '/cache/outbox/drag-icon.png',
    });
  });
});

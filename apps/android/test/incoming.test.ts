import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { incomingName, setVideoConverter, watchIncoming, type IncomingSource } from '../src/incoming';
import type { IncomingBatch } from '../src/native';

describe('incomingName', () => {
  test.each([
    ['IMG_2031.jpg', 'image/jpeg', 0, 'IMG_2031.jpg'],
    ['Party Cat.GIF', 'image/gif', 0, 'Party Cat.gif'],
    ['DCIM/Camera/pic.webp', 'image/webp', 0, 'pic.webp'],
    ['..\\..\\evil.png', 'image/png', 0, 'evil.png'],
    ['no extension', 'image/png', 0, 'no extension.png'],
    ['stickers.zip', 'application/zip', 0, 'stickers.zip'],
    [undefined, 'image/gif', 0, 'Shared sticker.gif'],
    [undefined, 'image/gif', 2, 'Shared sticker 3.gif'],
    ['', 'image/jpeg', 0, 'Shared sticker.jpg'],
    ['.png', 'image/png', 1, 'Shared sticker 2.png'],
    ['mystery', 'application/octet-stream', 0, 'mystery.bin'],
  ])('%j (%s) becomes %j', (raw, mime, position, expected) => {
    expect(incomingName(raw, mime, position)).toBe(expected);
  });
});

const png = new Uint8Array([137, 80, 78, 71]);

function source(batches: IncomingBatch[][], overrides: Partial<IncomingSource> = {}) {
  const queue = [...batches];
  const remove = vi.fn(async () => {});
  let notify = () => {};
  const made = {
    takePending: vi.fn(async () => ({ batches: queue.shift() ?? [] })),
    onShared: vi.fn(async (listener: () => void) => {
      notify = listener;
      return { remove };
    }),
    read: vi.fn(async () => new Blob([png])),
    discard: vi.fn(async () => {}),
    ...overrides,
  };
  return { made, remove, notify: () => notify() };
}

const batch = (overrides: Partial<IncomingBatch> = {}): IncomingBatch => ({
  dir: 'inbox/a1',
  files: [{ name: 'Cat.png', mime: 'image/png', uri: 'file:///cache/inbox/a1/0.png' }],
  skipped: [],
  ...overrides,
});

/** Lets the promises inside watchIncoming settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('watchIncoming', () => {
  test('delivers files that were already waiting, then removes the copies', async () => {
    const { made } = source([[batch()]]);
    const handler = vi.fn();
    watchIncoming(made, handler);
    await settle();

    expect(handler).toHaveBeenCalledTimes(1);
    const [files, skipped] = handler.mock.calls[0]!;
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('Cat.png');
    expect(files[0].type).toBe('image/png');
    expect(new Uint8Array(await files[0].arrayBuffer())).toEqual(png);
    expect(skipped).toEqual([]);
    expect(made.read).toHaveBeenCalledWith('file:///cache/inbox/a1/0.png');
    expect(made.discard).toHaveBeenCalledWith('inbox/a1');
  });

  test('delivers what arrives later when the native side says so', async () => {
    const { made, notify } = source([[], [batch({ dir: 'inbox/b2' })]]);
    const handler = vi.fn();
    watchIncoming(made, handler);
    await settle();
    expect(handler).not.toHaveBeenCalled();

    notify();
    await settle();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(made.discard).toHaveBeenCalledWith('inbox/b2');
  });

  test('reports files the native side could not take, and files that cannot be read', async () => {
    const { made } = source(
      [
        [
          batch({
            files: [
              { name: 'ok.png', mime: 'image/png', uri: 'file:///ok' },
              { name: 'gone.png', mime: 'image/png', uri: 'file:///gone' },
            ],
            skipped: [{ name: 'huge.gif', reason: 'Larger than 25 MB' }],
          }),
        ],
      ],
      {
        read: vi.fn(async (uri: string) => {
          if (uri.endsWith('gone')) throw new Error('nope');
          return new Blob([png]);
        }),
      },
    );
    const handler = vi.fn();
    watchIncoming(made, handler);
    await settle();

    const [files, skipped] = handler.mock.calls[0]!;
    expect(files.map((f: File) => f.name)).toEqual(['ok.png']);
    expect(skipped).toEqual([
      { name: 'huge.gif', reason: 'Larger than 25 MB' },
      { name: 'gone.png', reason: 'Couldn’t read it' },
    ]);
  });

  test('says nothing when nothing came', async () => {
    const { made } = source([[]]);
    const handler = vi.fn();
    watchIncoming(made, handler);
    await settle();
    expect(handler).not.toHaveBeenCalled();
  });

  test('a notification during a drain is not lost and a batch is not taken twice', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { made, notify } = source([[batch({ dir: 'inbox/first' })], [batch({ dir: 'inbox/second' })]], {
      read: vi.fn(async () => {
        await gate;
        return new Blob([png]);
      }),
    });
    const handler = vi.fn();
    watchIncoming(made, handler);
    await settle();
    notify();
    await settle();
    // Still reading the first batch: the second must wait.
    expect(made.takePending).toHaveBeenCalledTimes(1);

    release();
    await settle();
    expect(handler).toHaveBeenCalledTimes(2);
    expect(made.discard.mock.calls.map(([dir]) => dir)).toEqual(['inbox/first', 'inbox/second']);
  });

  test('keeps working after the native side fails once', async () => {
    const { made, notify } = source([[batch()]], {
      takePending: vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ batches: [batch()] }),
    });
    const handler = vi.fn();
    watchIncoming(made, handler);
    await settle();
    expect(handler).not.toHaveBeenCalled();

    notify();
    await settle();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test('stops listening when told to', async () => {
    const { made, remove } = source([[]]);
    const stop = watchIncoming(made, vi.fn());
    await settle();
    stop();
    await settle();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

describe('videos shared as GIFs', () => {
  test('a WhatsApp video is delivered as a GIF', async () => {
    const gifBytes = new Uint8Array([71, 73, 70, 56, 57, 97]);
    setVideoConverter(async () => new Blob([gifBytes], { type: 'image/gif' }));
    const { made } = source([
      [batch({ files: [{ name: 'VID-2026.mp4', mime: 'video/mp4', uri: 'file:///v' }] })],
    ]);
    const handler = vi.fn();
    watchIncoming(made, handler);
    await new Promise((r) => setTimeout(r, 10));
    const [files, skipped] = handler.mock.calls[0]!;
    expect(files.map((f: File) => [f.name, f.type])).toEqual([['VID-2026.gif', 'image/gif']]);
    expect(new Uint8Array(await files[0].arrayBuffer())).toEqual(gifBytes);
    expect(skipped).toEqual([]);
  });

  test('a video that cannot be converted is reported, not lost silently', async () => {
    setVideoConverter(async () => {
      throw new Error('no');
    });
    const { made } = source([[batch({ files: [{ name: 'clip.mp4', mime: 'video/mp4', uri: 'file:///v' }] })]]);
    const handler = vi.fn();
    watchIncoming(made, handler);
    await new Promise((r) => setTimeout(r, 10));
    const [files, skipped] = handler.mock.calls[0]!;
    expect(files).toEqual([]);
    expect(skipped).toHaveLength(1);
  });

  test('a video with sound stays a video sticker and is not converted', async () => {
    const convert = vi.fn(async () => new Blob([]));
    setVideoConverter(convert);
    const mp4 = new Uint8Array(readFileSync(new URL('../../../packages/core/test/fixtures/sound.mp4', import.meta.url)));
    const { made } = source([[batch({ files: [{ name: 'Sound.mp4', mime: 'video/mp4', uri: 'file:///v' }] })]], { read: vi.fn(async () => new Blob([mp4])) });
    const handler = vi.fn();
    watchIncoming(made, handler);
    await new Promise((r) => setTimeout(r, 10));
    const [files] = handler.mock.calls[0]!;
    expect(files.map((f: File) => [f.name, f.type])).toEqual([['Sound.mp4', 'video/mp4']]);
    expect(convert).not.toHaveBeenCalled();
  });
});

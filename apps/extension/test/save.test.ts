import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { Library } from '@stickerkit/core';
import { nameFromUrl, saveFromUrl } from '../lib/save';

const gif = readFileSync(new URL('../../../packages/core/test/fixtures/anim.gif', import.meta.url));
let count = 0;
const newLibrary = () => new Library({ name: `ext-${++count}` });
const serve = (body: BodyInit, init?: ResponseInit) => async () => new Response(body, init);

describe('nameFromUrl', () => {
  test.each([
    ['https://example.com/a/Party%20Cat.gif?size=160#x', 'Party Cat.gif'],
    ['https://example.com/images/', 'Saved sticker'],
    ['https://example.com/%E0%A4%A.png', 'Saved sticker'],
    ['data:image/png;base64,AAAA', 'Saved sticker'],
  ])('names %s', (url, name) => {
    expect(nameFromUrl(url)).toBe(name);
  });
});

describe('saveFromUrl', () => {
  test('downloads the image into the library', async () => {
    const lib = newLibrary();
    const result = await saveFromUrl(lib, 'https://example.com/Party%20Cat.gif', serve(gif));
    expect(result).toEqual({ ok: true, message: 'Saved to Sticker Kit' });
    expect((await lib.list())[0].name).toBe('Party Cat');
  });

  test('says when it is already there', async () => {
    const lib = newLibrary();
    await saveFromUrl(lib, 'https://example.com/a.gif', serve(gif));
    const again = await saveFromUrl(lib, 'https://example.com/b.gif', serve(gif));
    expect(again).toEqual({ ok: true, message: 'Already in your library' });
  });

  test.each([
    ['a refusal', serve('no', { status: 403 }), 'The site wouldn’t send that image (403)'],
    ['a web page', serve('<html></html>'), 'Not a PNG, JPEG, GIF, WebP, MP4 or WebM file'],
    ['a huge file', serve('x', { headers: { 'content-length': '99999999' } }), 'Larger than 25 MB'],
    [
      'a failed download',
      async () => {
        throw new TypeError('Failed to fetch');
      },
      'Couldn’t download that image. Save it to your device and add the file.',
    ],
  ])('explains %s', async (_what, fetcher, message) => {
    const lib = newLibrary();
    expect(await saveFromUrl(lib, 'https://example.com/a.gif', fetcher)).toEqual({ ok: false, message });
    expect(await lib.list()).toEqual([]);
  });
});

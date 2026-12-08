import { MAX_FILE_BYTES, type Library } from '@stickerkit/core';

export interface SaveResult {
  ok: boolean;
  message: string;
}

export function nameFromUrl(url: string): string {
  try {
    const { protocol, pathname } = new URL(url);
    if (protocol === 'data:') return 'Saved sticker';
    return decodeURIComponent(pathname.slice(pathname.lastIndexOf('/') + 1)).trim() || 'Saved sticker';
  } catch {
    return 'Saved sticker';
  }
}

export async function saveFromUrl(
  lib: Library,
  url: string,
  fetcher: (url: string) => Promise<Response> = (target) => fetch(target),
): Promise<SaveResult> {
  const fail = (message: string): SaveResult => ({ ok: false, message });
  let bytes: Uint8Array;
  try {
    const response = await fetcher(url);
    if (!response.ok) return fail(`The site wouldn’t send that image (${response.status})`);
    if (Number(response.headers.get('content-length')) > MAX_FILE_BYTES) return fail('Larger than 25 MB');
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return fail('Couldn’t download that image. Save it to your device and add the file.');
  }
  const report = await lib.add([{ name: nameFromUrl(url), bytes }]);
  if (report.skipped.length) return fail(report.skipped[0].reason);
  return { ok: true, message: report.added.length ? 'Saved to Sticker Kit' : 'Already in your library' };
}

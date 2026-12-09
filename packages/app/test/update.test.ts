import { describe, expect, test, vi } from 'vitest';
import {
  assetNamed,
  compareVersions,
  fetchLatestRelease,
  isNewer,
  parseVersion,
  plainNotes,
  readRelease,
} from '../src/update';

const DOWNLOAD = 'https://github.com/HeyItsDean/sticker-kit/releases/download/v0.2.0';
const digest = 'a'.repeat(64);

const release = (overrides: Record<string, unknown> = {}) => ({
  tag_name: 'v0.2.0',
  html_url: 'https://github.com/HeyItsDean/sticker-kit/releases/tag/v0.2.0',
  body: '## What’s new\n\n- **Share** into the app\n',
  draft: false,
  prerelease: false,
  assets: [
    { name: 'sticker-kit-android.apk', browser_download_url: `${DOWNLOAD}/sticker-kit-android.apk`, size: 9, digest: `sha256:${digest}` },
    { name: 'sticker-kit-chrome.zip', browser_download_url: `${DOWNLOAD}/sticker-kit-chrome.zip`, size: 5 },
  ],
  ...overrides,
});

describe('versions', () => {
  test.each([
    ['0.2.0', '0.1.0', 1],
    ['0.10.0', '0.9.0', 1],
    ['1.0.0', '0.99.99', 1],
    ['0.1.0', '0.1.0', 0],
    ['v0.1.1', '0.1.0', 1],
    ['0.1.0', '0.1.1', -1],
    ['1.0.0-beta.1', '1.0.0', -1],
    ['1.0.0-beta.2', '1.0.0-beta.10', -1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['1.0.0-1', '1.0.0-alpha', -1],
  ])('%s against %s', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
  });

  test('rejects text that is not a version', () => {
    expect(parseVersion('latest-build')).toBeNull();
    expect(parseVersion('1.2')).toBeNull();
    expect(() => compareVersions('latest-build', '0.1.0')).toThrow(/Not a version/);
  });

  test('isNewer is false for equal and older versions', () => {
    expect(isNewer('0.2.0', '0.1.0')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.0.9', '0.1.0')).toBe(false);
  });
});

describe('readRelease', () => {
  test('reads the version, notes and downloads', () => {
    const update = readRelease(release())!;
    expect(update.version).toBe('0.2.0');
    expect(update.notes).toBe('What’s new\n\n- Share into the app');
    expect(update.pageUrl).toBe('https://github.com/HeyItsDean/sticker-kit/releases/tag/v0.2.0');
    expect(assetNamed(update, 'sticker-kit-android.apk')).toEqual({
      name: 'sticker-kit-android.apk',
      url: `${DOWNLOAD}/sticker-kit-android.apk`,
      size: 9,
      sha256: digest,
    });
    expect(assetNamed(update, 'sticker-kit-chrome.zip')?.sha256).toBeUndefined();
    expect(assetNamed(update, 'missing.apk')).toBeUndefined();
    expect(assetNamed(update, null)).toBeUndefined();
  });

  test('ignores drafts, pre-releases and tags that are not versions', () => {
    expect(readRelease(release({ draft: true }))).toBeNull();
    expect(readRelease(release({ prerelease: true }))).toBeNull();
    expect(readRelease(release({ tag_name: 'latest-build' }))).toBeNull();
    expect(readRelease(null)).toBeNull();
    expect(readRelease('nope')).toBeNull();
  });

  test('refuses download links that do not point at this project’s releases', () => {
    const update = readRelease(
      release({
        assets: [
          { name: 'evil.apk', browser_download_url: 'https://example.com/evil.apk', size: 1 },
          { name: 'other.apk', browser_download_url: 'https://github.com/someone/else/releases/download/v1/other.apk', size: 1 },
          {
            name: 'spoof.apk',
            browser_download_url: 'https://github.com.evil.com/HeyItsDean/sticker-kit/releases/download/v1/spoof.apk',
            size: 1,
          },
          {
            name: 'plain.apk',
            browser_download_url: 'http://github.com/HeyItsDean/sticker-kit/releases/download/v1/plain.apk',
            size: 1,
          },
          { name: 'ok.apk', browser_download_url: `${DOWNLOAD}/ok.apk`, size: 1 },
        ],
      }),
    )!;
    expect(update.assets.map((a) => a.name)).toEqual(['ok.apk']);
  });

  test('falls back to the releases page when the page link is somewhere else', () => {
    expect(readRelease(release({ html_url: 'https://example.com/x' }))!.pageUrl).toBe(
      'https://github.com/HeyItsDean/sticker-kit/releases',
    );
  });

  test('keeps only a well-formed SHA-256 digest', () => {
    const update = readRelease(
      release({ assets: [{ name: 'a.apk', browser_download_url: `${DOWNLOAD}/a.apk`, size: 1, digest: 'sha1:abc' }] }),
    )!;
    expect(update.assets[0]!.sha256).toBeUndefined();
  });
});

describe('plainNotes', () => {
  test('strips Markdown and keeps long notes short', () => {
    expect(plainNotes('# Title\n\n[a link](https://x.test) and `code`')).toBe('Title\n\na link and code');
    const long = plainNotes('word '.repeat(1000), 100);
    expect(long.length).toBeLessThanOrEqual(101);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('fetchLatestRelease', () => {
  const respond = (status: number, body: unknown = {}) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  test('returns the release', async () => {
    const fetcher = respond(200, release());
    const update = await fetchLatestRelease(fetcher);
    expect(update?.version).toBe('0.2.0');
    expect(String(fetcher.mock.calls[0]![0])).toBe('https://api.github.com/repos/HeyItsDean/sticker-kit/releases/latest');
  });

  test('says there is nothing when no release exists yet', async () => {
    expect(await fetchLatestRelease(respond(404))).toBeNull();
  });

  test('explains a failure', async () => {
    await expect(fetchLatestRelease(vi.fn(async () => Promise.reject(new TypeError('x'))))).rejects.toThrow(/reach GitHub/);
    await expect(fetchLatestRelease(respond(403))).rejects.toThrow(/limiting/);
    await expect(fetchLatestRelease(respond(500))).rejects.toThrow(/500/);
  });
});

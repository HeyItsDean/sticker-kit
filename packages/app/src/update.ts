// Finding out whether a newer release exists. Nothing here touches the screen or the device.

export const REPO = 'HeyItsDean/sticker-kit';
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;
const PAGE_PREFIX = `https://github.com/${REPO}/`;

export interface UpdateAsset {
  name: string;
  url: string;
  size: number;
  /** Lower-case hex SHA-256, when GitHub reports one. */
  sha256?: string;
}

export interface UpdateInfo {
  version: string;
  /** Release notes as plain text. */
  notes: string;
  pageUrl: string;
  assets: UpdateAsset[];
}

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export interface ParsedVersion {
  core: [number, number, number];
  pre: string[];
}

export function parseVersion(text: string): ParsedVersion | null {
  const match = VERSION.exec(text.trim());
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  };
}

/** Positive when `a` is newer than `b`. Follows semver; a version with a pre-release tag is older than the plain one. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) throw new Error(`Not a version number: ${left ? b : a}`);
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i]! - right.core[i]!;
  }
  if (left.pre.length === 0 || right.pre.length === 0) return right.pre.length - left.pre.length;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i];
    const y = right.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const numeric = /^\d+$/.test(x) && /^\d+$/.test(y);
    if (numeric) return Number(x) - Number(y);
    if (/^\d+$/.test(x)) return -1;
    if (/^\d+$/.test(y)) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export const isNewer = (candidate: string, current: string) => compareVersions(candidate, current) > 0;

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** Release notes arrive as Markdown; this keeps them readable as plain text and bounded in size. */
export function plainNotes(markdown: string, limit = 1200): string {
  const text = markdown
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}

/**
 * Reads one GitHub release. Anything that does not look like a published release of this project
 * is refused, and so is any download link that does not point back at this project's own releases.
 */
export function readRelease(data: unknown): UpdateInfo | null {
  const release = record(data);
  if (!release || release.draft === true || release.prerelease === true) return null;
  const tag = release.tag_name;
  if (typeof tag !== 'string' || !parseVersion(tag)) return null;
  const version = tag.trim().replace(/^v/, '');
  const page = typeof release.html_url === 'string' && release.html_url.startsWith(PAGE_PREFIX) ? release.html_url : RELEASES_PAGE;

  const assets: UpdateAsset[] = [];
  for (const item of Array.isArray(release.assets) ? release.assets : []) {
    const asset = record(item);
    if (!asset || typeof asset.name !== 'string' || typeof asset.browser_download_url !== 'string') continue;
    if (!asset.browser_download_url.startsWith(DOWNLOAD_PREFIX)) continue;
    const digest = typeof asset.digest === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(asset.digest) : null;
    assets.push({
      name: asset.name,
      url: asset.browser_download_url,
      size: typeof asset.size === 'number' ? asset.size : 0,
      ...(digest && { sha256: digest[1]!.toLowerCase() }),
    });
  }
  return {
    version,
    notes: plainNotes(typeof release.body === 'string' ? release.body : ''),
    pageUrl: page,
    assets,
  };
}

/** Asks GitHub for the newest published release. Rejects with a readable message when it cannot. */
export async function fetchLatestRelease(
  fetcher: typeof fetch = (...args) => fetch(...args),
  signal?: AbortSignal,
): Promise<UpdateInfo | null> {
  let response: Response;
  try {
    response = await fetcher(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' }, signal });
  } catch {
    throw new Error('Couldn’t reach GitHub. Check your connection');
  }
  // No release has been published yet.
  if (response.status === 404) return null;
  if (response.status === 403 || response.status === 429) throw new Error('GitHub is limiting requests. Try again later');
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return readRelease(await response.json());
}

/** The file to download for this platform, if the release has one. */
export function assetNamed(update: UpdateInfo, name: string | null | undefined): UpdateAsset | undefined {
  return name ? update.assets.find((asset) => asset.name === name) : undefined;
}

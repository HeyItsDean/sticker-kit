// The one place that knows where this project writes its version number.
// packages/app/package.json is the source of truth; `node scripts/set-version.mjs 0.2.0` rewrites the rest.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const json = (path) => ({
  path,
  read: (text) => JSON.parse(text).version,
  write: (text, version) => text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`),
});

/** Where the version lives. Each target reads it back from, and writes it into, one file. */
export const TARGETS = [
  json('packages/app/package.json'),
  json('packages/core/package.json'),
  json('apps/web/package.json'),
  json('apps/extension/package.json'),
  json('apps/desktop/package.json'),
  json('apps/android/package.json'),
  json('apps/desktop/src-tauri/tauri.conf.json'),
  {
    path: 'apps/desktop/src-tauri/Cargo.toml',
    read: (text) => /^version\s*=\s*"([^"]+)"/m.exec(text)?.[1],
    write: (text, version) => text.replace(/^(version\s*=\s*")[^"]*(")/m, `$1${version}$2`),
  },
  {
    // Cargo rewrites this file itself on the next build; keeping it in step stops that showing up as a diff.
    path: 'apps/desktop/src-tauri/Cargo.lock',
    read: (text) => /name = "sticker-kit"\nversion = "([^"]+)"/.exec(text)?.[1],
    write: (text, version) => text.replace(/(name = "sticker-kit"\nversion = ")[^"]*(")/, `$1${version}$2`),
  },
  {
    path: 'apps/android/android/app/build.gradle',
    read: (text) => /versionName\s+"([^"]+)"/.exec(text)?.[1],
    write: (text, version) => text.replace(/(versionName\s+")[^"]*(")/, `$1${version}$2`),
  },
];

/** Every place's current version, by file. */
export function readVersions(root) {
  return Object.fromEntries(TARGETS.map((t) => [t.path, t.read(readFileSync(join(root, t.path), 'utf8'))]));
}

/** Writes `version` into every place and returns the files that changed. */
export function setVersion(root, version) {
  if (!VERSION_PATTERN.test(version)) throw new Error(`“${version}” is not a version like 1.2.3`);
  const changed = [];
  for (const target of TARGETS) {
    const file = join(root, target.path);
    const before = readFileSync(file, 'utf8');
    const after = target.write(before, version);
    if (target.read(after) !== version) throw new Error(`Could not set the version in ${target.path}`);
    if (after !== before) {
      writeFileSync(file, after);
      changed.push(target.path);
    }
  }
  return changed;
}

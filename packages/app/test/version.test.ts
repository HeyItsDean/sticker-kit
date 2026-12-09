import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { TARGETS, VERSION_PATTERN, readVersions, setVersion } from '../../../scripts/versions.mjs';
import { APP_VERSION } from '../src/version';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const scratch = mkdtempSync(join(tmpdir(), 'stickerkit-version-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('the version number', () => {
  test('is the same in every file that carries it', () => {
    const versions = readVersions(root);
    expect(Object.keys(versions)).toHaveLength(TARGETS.length);
    for (const [file, version] of Object.entries(versions)) expect([file, version]).toEqual([file, APP_VERSION]);
  });

  test('is a version the update check can compare', () => {
    expect(APP_VERSION).toMatch(VERSION_PATTERN);
  });

  test('setVersion rewrites every file, leaves the rest of each alone, and rejects what is not a version', () => {
    for (const target of TARGETS) {
      mkdirSync(dirname(join(scratch, target.path)), { recursive: true });
      cpSync(join(root, target.path), join(scratch, target.path));
    }
    const before = Object.fromEntries(TARGETS.map((t) => [t.path, readFileSync(join(scratch, t.path), 'utf8')]));

    expect(setVersion(scratch, '9.8.7-beta.1')).toHaveLength(TARGETS.length);
    expect(Object.values(readVersions(scratch))).toEqual(TARGETS.map(() => '9.8.7-beta.1'));
    // Only the version moved: putting the old one back gives the original files.
    setVersion(scratch, APP_VERSION);
    for (const target of TARGETS) expect(readFileSync(join(scratch, target.path), 'utf8')).toBe(before[target.path]);

    expect(setVersion(scratch, APP_VERSION)).toEqual([]);
    for (const bad of ['v1.2.3', '1.2', 'latest', '1.2.3; rm -rf /']) expect(() => setVersion(scratch, bad)).toThrow(/not a version/);
  });
});

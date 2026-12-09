import { describe, expect, test } from 'vitest';
import { checkIsDue, DEFAULT_SETTINGS, readSettings } from '../src/updates';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const stored = (value: string | null) => ({ getItem: () => value });

describe('readSettings', () => {
  test('starts with checking on and nothing dismissed', () => {
    expect(readSettings(stored(null))).toEqual(DEFAULT_SETTINGS);
    expect(readSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });

  test('reads what was saved', () => {
    expect(readSettings(stored('{"auto":false,"checkedAt":5,"dismissed":"0.2.0"}'))).toEqual({
      auto: false,
      checkedAt: 5,
      dismissed: '0.2.0',
    });
  });

  test('ignores damaged or wrongly typed values', () => {
    expect(readSettings(stored('not json'))).toEqual(DEFAULT_SETTINGS);
    expect(readSettings(stored('{"auto":"no","checkedAt":"yesterday","dismissed":7}'))).toEqual(DEFAULT_SETTINGS);
  });
});

describe('checkIsDue', () => {
  test('checks about once a day', () => {
    expect(checkIsDue({ ...DEFAULT_SETTINGS, checkedAt: 0 }, NOW)).toBe(true);
    expect(checkIsDue({ ...DEFAULT_SETTINGS, checkedAt: NOW - DAY + 1000 }, NOW)).toBe(false);
    expect(checkIsDue({ ...DEFAULT_SETTINGS, checkedAt: NOW - DAY }, NOW)).toBe(true);
  });

  test('never checks when the person turned it off', () => {
    expect(checkIsDue({ auto: false, checkedAt: 0, dismissed: '' }, NOW)).toBe(false);
  });

  test('treats a time in the future, from a clock that was wrong, as due', () => {
    expect(checkIsDue({ ...DEFAULT_SETTINGS, checkedAt: NOW + DAY }, NOW)).toBe(true);
  });
});

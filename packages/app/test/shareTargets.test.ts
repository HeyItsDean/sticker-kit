import { describe, expect, test } from 'vitest';
import { DEFAULT_SHARE, SHARE_IDS, chooseDelivery, readShareChoice, shownPlatforms } from '../src/shareTargets';
import { platformById } from '../src/platforms/profiles';
import { BRAND_PATHS } from '../src/brandIcons';

describe('share buttons choice', () => {
  test('starts with the four main chat apps on, in order', () => {
    expect(shownPlatforms(DEFAULT_SHARE).map((p) => p.id)).toEqual(['whatsapp', 'telegram', 'signal', 'discord']);
  });

  test('every id is a real, listed platform', () => {
    for (const id of SHARE_IDS) expect(platformById(id), id).toBeTruthy();
  });

  test('every button has a logo glyph on a 24 px grid', () => {
    for (const id of SHARE_IDS) expect(BRAND_PATHS[id], id).toMatch(/^M[\d.\- ]/);
  });

  test('keeps the order and what is off', () => {
    const choice = readShareChoice({ order: ['discord', 'whatsapp', 'telegram'], off: ['telegram'] });
    expect(shownPlatforms(choice).map((p) => p.id)).toEqual(['discord', 'whatsapp', 'signal']);
  });

  test('repairs bad saved data: unknown ids, repeats, missing platforms', () => {
    const choice = readShareChoice({ order: ['signal', 'signal', 'myspace', 7], off: ['myspace'] });
    expect(choice.order).toEqual(['signal', ...SHARE_IDS.filter((id) => id !== 'signal')]);
    expect(new Set(choice.order).size).toBe(SHARE_IDS.length);
    // Platforms added later start off unless they are one of the main four.
    expect(choice.off).toContain('x');
    expect(choice.off).not.toContain('whatsapp');
  });

  test.each([null, undefined, 'x', 3, {}, { order: 'nope' }])('falls back to the default for %j', (saved) => {
    expect(readShareChoice(saved)).toEqual(DEFAULT_SHARE);
  });
});

describe('how a made file is handed over', () => {
  const telegram = platformById('telegram')!;

  test('uses the share sheet when there is one, and says to pick the app', () => {
    const d = chooseDelivery(['share', 'copy', 'save'], false);
    expect(d.action).toBe('share');
    expect(d.hint(telegram)).toContain('Telegram');
  });

  test('copies a still picture on a computer with no share sheet', () => {
    expect(chooseDelivery(['copy', 'save'], false).action).toBe('copy');
  });

  test('prefers copying the file where that works, which keeps a moving picture moving', () => {
    expect(chooseDelivery(['copy', 'copyFile', 'save'], true).action).toBe('copyFile');
  });

  test('never copies a moving picture as an image; saves it and says what to do next', () => {
    const d = chooseDelivery(['save'], true);
    expect(d.action).toBe('save');
    expect(d.hint(platformById('signal')!)).toMatch(/Saved.*Signal/);
  });
});

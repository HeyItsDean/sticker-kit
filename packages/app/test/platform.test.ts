import { afterEach, describe, expect, test, vi } from 'vitest';
import { createWebPlatform, safeFileName, webActions } from '../src/platform';

const still = { name: 'a', mime: 'image/png', animated: false } as const;
const gif = { name: 'a', mime: 'image/gif', animated: true } as const;
const mouse = { canShare: false, touch: false };

describe('webActions', () => {
  test('offers copy first for a still image on a computer', () => {
    expect(webActions(still, mouse)).toEqual(['copy', 'save']);
    expect(webActions(still, { canShare: true, touch: false })).toEqual(['copy', 'share', 'save']);
  });

  test('offers the share sheet first on a touch device that has one', () => {
    expect(webActions(still, { canShare: true, touch: true })).toEqual(['share', 'copy', 'save']);
  });

  test('never offers image copy for something that moves, which would freeze it', () => {
    expect(webActions(gif, mouse)).toEqual(['save']);
    expect(webActions(gif, { canShare: true, touch: true })).toEqual(['share', 'save']);
  });
});

describe('safeFileName', () => {
  test.each([
    ['Party Cat', 'Party Cat.gif'],
    ['what?!: a <cat> | "dog" */\\', 'what! a cat dog.gif'],
    ['  ..hidden..  ', 'hidden.gif'],
    ['CON', 'CON sticker.gif'],
    ['', 'sticker.gif'],
    ['tab\there\u0000', 'tab here.gif'],
    ['😂 mood', '😂 mood.gif'],
  ])('turns %j into a name every system accepts', (input, expected) => {
    expect(safeFileName(input, 'gif')).toBe(expected);
  });

  test('keeps names short without splitting an emoji', () => {
    const name = safeFileName('😂'.repeat(200), 'png');
    expect(name).toBe(`${'😂'.repeat(60)}.png`);
  });
});

describe('createWebPlatform', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('does not offer the share sheet inside the extension side panel, where it fails', () => {
    vi.stubGlobal('navigator', { canShare: () => true });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect(createWebPlatform('web').actions(still)).toContain('share');
    expect(createWebPlatform('extension').actions(still)).toEqual(['copy', 'save']);
  });
});

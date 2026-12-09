import { afterEach, describe, expect, test, vi } from 'vitest';
import { createWebPlatform, failureMessage, reason, safeFileName, webActions } from '../src/platform';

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

  test('an extension loaded by hand checks for updates; one from the store leaves that to the browser', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect(createWebPlatform('extension').updates).toBeDefined();
    expect(createWebPlatform('extension', { storeManaged: true }).updates).toBeUndefined();
    expect(createWebPlatform('web').updates).toBeUndefined();
  });
});

test('reason gives a sentence fragment that can be followed by a full stop', () => {
  expect(reason(new Error('The request is not allowed.'))).toBe('The request is not allowed');
  expect(reason('clipboard unavailable')).toBe('clipboard unavailable');
  expect(reason(undefined)).toBe('something went wrong');
});

test('a failed send only suggests saving where saving exists', () => {
  const error = new Error('Blocked.');
  expect(failureMessage('copy', error, ['copy', 'save'])).toBe('Couldn’t copy image: Blocked. Try “Save file”.');
  expect(failureMessage('share', error, ['share'])).toBe('Couldn’t share: Blocked.');
  expect(failureMessage('save', error, ['copy', 'save'])).toBe('Couldn’t save file: Blocked.');
});

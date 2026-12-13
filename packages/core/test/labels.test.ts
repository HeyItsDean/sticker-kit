import { expect, test } from 'vitest';
import { CATEGORY_LABEL, countLabel } from '../src/category';

test('counts use the word for the kind, singular and plural', () => {
  expect(countLabel(1, 'stickers')).toBe('1 sticker');
  expect(countLabel(3, 'gifs')).toBe('3 animations');
  expect(countLabel(1, 'gifs')).toBe('1 animation');
  expect(countLabel(0, 'emoticons')).toBe('0 emoticons');
  expect(countLabel(1, 'emoticons')).toBe('1 emoticon');
  expect(countLabel(2)).toBe('2 stickers');
});

test('moving pictures are called animations', () => {
  expect(CATEGORY_LABEL.gifs).toBe('Animations');
});

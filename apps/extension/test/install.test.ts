import { describe, expect, it } from 'vitest';
import { isStoreManaged } from '../lib/install';

describe('isStoreManaged', () => {
  it('trusts the store only for a store install', () => {
    expect(isStoreManaged('normal')).toBe(true);
  });

  it('keeps the update check for folders, zips and anything unknown', () => {
    for (const type of ['development', 'sideload', 'admin', 'other', '', undefined]) {
      expect(isStoreManaged(type)).toBe(false);
    }
  });
});

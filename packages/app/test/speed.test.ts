import { describe, expect, test } from 'vitest';
import { SpeedMeter, formatBytes, formatEta, formatSpeed } from '../src/sync/speed';

describe('speed meter', () => {
  test('says nothing until there is enough to go on', () => {
    const m = new SpeedMeter();
    expect(m.speed()).toBeNull();
    m.add(0, 0);
    m.add(1000, 200);
    expect(m.speed()).toBeNull();
  });

  test('measures bytes per second and time left', () => {
    const m = new SpeedMeter();
    for (let t = 0; t <= 4; t++) m.add(t * 100_000, t * 1000);
    expect(m.speed()).toBe(100_000);
    expect(m.eta(1_000_000)).toBe(6);
  });

  test('only looks at the recent past, so a fast start does not hide a slowdown', () => {
    const m = new SpeedMeter(5000);
    m.add(0, 0);
    m.add(10_000_000, 1000);
    for (let t = 2; t <= 12; t++) m.add(10_000_000 + (t - 1) * 1000, t * 1000);
    expect(m.speed()!).toBeLessThan(5000);
  });

  test('starts over when the count goes backwards (a new attempt)', () => {
    const m = new SpeedMeter();
    m.add(5000, 0);
    m.add(9000, 2000);
    m.add(0, 3000);
    expect(m.speed()).toBeNull();
  });
});

describe('formatting', () => {
  test('sizes, speeds and times read naturally', () => {
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatSpeed(2 * 1024 * 1024)).toBe('2.0 MB/s');
    expect(formatEta(3)).toBe('a few seconds left');
    expect(formatEta(42)).toBe('about 40 s left');
    expect(formatEta(300)).toBe('about 5 min left');
    expect(formatEta(7500)).toBe('about 2 h 5 min left');
  });
});

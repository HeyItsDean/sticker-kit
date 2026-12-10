import { describe, expect, test } from 'vitest';
import type { Link } from '../src/sync/link';
import { canResume, runWithResume } from '../src/sync/resume';

const fakeLink = (closed: { n: number; lingers: number[] }): Link => ({
  transport: { send: async () => undefined, receive: async () => ({ type: 'done' }) },
  close: async (linger = 0) => {
    closed.n++;
    closed.lingers.push(linger);
  },
});

const base = { lingerMs: 2500, sleep: async () => undefined };

describe('resuming a sync', () => {
  test('a dropped connection is reopened and the work run again until it finishes', async () => {
    const closed = { n: 0, lingers: [] as number[] };
    let runs = 0;
    const resumed: number[] = [];
    const result = await runWithResume({
      ...base,
      open: async () => fakeLink(closed),
      run: async () => {
        if (++runs < 3) throw new Error('The other device disconnected before the sync finished. Try again.');
        return 'ok';
      },
      onResume: (n) => resumed.push(n),
    });
    expect(result).toBe('ok');
    expect(runs).toBe(3);
    expect(resumed).toEqual([1, 2]);
    // Every link is closed; only the last, finished one lingers.
    expect(closed).toEqual({ n: 3, lingers: [0, 0, 2500] });
  });

  test('reconnecting waits a shorter time than the first connection', async () => {
    const waits: (number | undefined)[] = [];
    let runs = 0;
    await runWithResume({
      ...base,
      open: async (wait) => (waits.push(wait), fakeLink({ n: 0, lingers: [] })),
      run: async () => {
        if (++runs === 1) throw new Error('Nothing has arrived from the other device for 45 seconds.');
      },
    });
    expect(waits[0]).toBeUndefined();
    expect(waits[1]).toBeLessThan(120_000);
  });

  test('problems that trying again cannot fix are not retried', async () => {
    for (const message of ['The other device uses a different sync version', 'The other device did not accept the code.', 'Sync out of step: expected want, got done']) {
      let runs = 0;
      await expect(
        runWithResume({ ...base, open: async () => fakeLink({ n: 0, lingers: [] }), run: async () => (runs++, Promise.reject(new Error(message))) }),
      ).rejects.toThrow(message);
      expect(runs).toBe(1);
    }
    expect(canResume(new Error('Cancelled'))).toBe(false);
    expect(canResume(new Error('connection reset'))).toBe(true);
  });

  test('gives up after the allowed number of drops', async () => {
    let runs = 0;
    await expect(
      runWithResume({ ...base, retries: 2, open: async () => fakeLink({ n: 0, lingers: [] }), run: async () => (runs++, Promise.reject(new Error('dropped'))) }),
    ).rejects.toThrow('dropped');
    expect(runs).toBe(3);
  });

  test('never connecting at all is reported at once, not retried', async () => {
    let opens = 0;
    await expect(
      runWithResume({ ...base, open: async () => (opens++, Promise.reject(new Error('No other device joined with this code in time.'))), run: async () => 1 }),
    ).rejects.toThrow('No other device joined');
    expect(opens).toBe(1);
  });

  test('cancelling stops the loop', async () => {
    const controller = new AbortController();
    let runs = 0;
    await expect(
      runWithResume({
        ...base,
        signal: controller.signal,
        open: async () => fakeLink({ n: 0, lingers: [] }),
        run: async () => {
          runs++;
          controller.abort();
          throw new Error('dropped');
        },
      }),
    ).rejects.toThrow('dropped');
    expect(runs).toBe(1);
  });
});

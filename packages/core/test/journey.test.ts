import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { exportBackup, importArchive } from '../src/backup';
import { appendHop, cleanJourney, dayOf, MAX_HOPS, mergeJourney, newHop, originOf, removeHops, type Hop } from '../src/journey';
import { Library } from '../src/library';
import { receiveCollections, sendCollections } from '../src/share';
import type { Message, Transport } from '../src/sync';
import { fixture } from './helpers';

let n = 0;
const lib = () => new Library({ name: `journey-${++n}` });
const hop = (kind: Hop['kind'], place: string, day = 20000, id?: string): Hop => ({ id: id ?? newHop(kind, place).id, kind, day, place });

function pair(): [Transport, Transport] {
  const queues: [Message[], Message[]] = [[], []];
  const waits: [((m: Message) => void)[], ((m: Message) => void)[]] = [[], []];
  const end = (me: 0 | 1): Transport => ({
    async send(m) {
      const w = waits[1 - me].shift();
      if (w) w(m);
      else queues[1 - me].push(m);
    },
    receive: () => new Promise((resolve) => (queues[me].length ? resolve(queues[me].shift()!) : waits[me].push(resolve))),
  });
  return [end(0), end(1)];
}

describe('hops', () => {
  test('a hop holds only an id, a kind, a day and a country', () => {
    const h = newHop('made', 'CA', Date.UTC(2026, 11, 12, 23, 59));
    expect(Object.keys(h).sort()).toEqual(['day', 'id', 'kind', 'place']);
    expect(h.day).toBe(dayOf(Date.UTC(2026, 11, 12)));
    expect(h.id).toMatch(/^[0-9a-f]{12}$/);
    expect(newHop('made', 'CA').id).not.toBe(h.id);
    expect(() => newHop('made', 'Canada')).toThrow();
  });

  test('cleaning drops anything odd and anything extra', () => {
    const good = hop('shared', 'JP');
    const cleaned = cleanJourney([
      { ...good, lat: 35.6, lon: 139.7, device: 'abc' },
      { ...good, id: 'zzzz' },
      { ...good, id: 'aaaaaaaaaaaa', place: 'jp' },
      { ...good, id: 'bbbbbbbbbbbb', kind: 'teleported' },
      { ...good, id: 'cccccccccccc', day: 1.5 },
      good,
      null,
      'x',
    ]);
    expect(cleaned).toEqual([good]);
    expect(cleanJourney('nope')).toEqual([]);
  });

  test('joining trails keeps each hop once, in day order, origin first', () => {
    const a = [hop('made', 'CA', 100, 'a00000000001'), hop('shared', 'CA', 105, 'a00000000002')];
    const b = [hop('made', 'CA', 100, 'a00000000001'), hop('received', 'JP', 103, 'b00000000001')];
    const joined = mergeJourney(a, b);
    expect(joined.map((h) => h.id)).toEqual(['a00000000001', 'b00000000001', 'a00000000002']);
    expect(originOf(joined)).toBe('CA');
  });

  test('a long trail keeps its origin and its latest hops', () => {
    const many = Array.from({ length: MAX_HOPS + 10 }, (_, i) => hop('shared', 'US', i, i.toString(16).padStart(12, '0')));
    const kept = mergeJourney(many, []);
    expect(kept).toHaveLength(MAX_HOPS);
    expect(kept[0]!.day).toBe(0);
    expect(kept.at(-1)!.day).toBe(MAX_HOPS + 9);
  });
});

describe('storing hops', () => {
  test('appending marks the sticker changed, and clearing takes only the named hops back', async () => {
    const a = lib();
    const [id] = (await a.add([{ name: 'cat.gif', bytes: fixture('anim.gif') }])).added;
    const mine = newHop('made', 'CA');
    const theirs = hop('received', 'JP');
    const before = (await a.db.stickers.get(id!))!.updatedAt;
    await appendHop(a, [id!], theirs, 1);
    await appendHop(a, [id!], mine, 2);
    const after = (await a.db.stickers.get(id!))!;
    expect(after.journey).toHaveLength(2);
    expect(after.updatedAt).toBeGreaterThan(before);
    expect(await removeHops(a, new Set([mine.id]))).toBe(1);
    expect((await a.db.stickers.get(id!))!.journey).toEqual([theirs]);
  });
});

describe('sharing trails', () => {
  async function setup() {
    const a = lib();
    const [cat, dog] = (await a.add([{ name: 'cat.gif', bytes: fixture('anim.gif') }, { name: 'dog.png', bytes: fixture('still.png') }])).added;
    await appendHop(a, [cat!, dog!], newHop('made', 'CA'));
    const memes = await a.createCollection('Memes');
    await a.addToCollection(memes.id, [cat!]);
    const quiet = await a.createCollection('Quiet');
    await a.addToCollection(quiet.id, [dog!]);
    return { a, memes, quiet };
  }
  const run = async (from: Library, to: Library, ids: string[], send: Parameters<typeof sendCollections>[3], got: Parameters<typeof receiveCollections>[3]) => {
    const [x, y] = pair();
    return Promise.all([sendCollections(from, x, ids, send), receiveCollections(to, y, async () => true, got)]);
  };

  test('a send adds a shared hop, the receiver adds an arrived hop, and the trail grows', async () => {
    const { a, memes } = await setup();
    const b = lib();
    const [sent] = await run(a, b, [memes.id], { journey: { hop: newHop('shared', 'CA') } }, { hop: newHop('received', 'JP'), keep: true });
    expect(sent.accepted && sent.stickers).toBe(1);
    const [got] = await b.list();
    expect(got!.journey!.map((h) => [h.kind, h.place])).toEqual([['made', 'CA'], ['shared', 'CA'], ['received', 'JP']]);
    // The sender holds the hop it added too, so its own globe shows it.
    expect((await a.list()).find((s) => s.name === 'cat')!.journey).toHaveLength(2);
  });

  test('with journeys off, nothing is added and no trail travels', async () => {
    const { a, memes } = await setup();
    const b = lib();
    await run(a, b, [memes.id], { journey: { off: true } }, { hop: null, keep: false });
    const [got] = await b.list();
    expect(got!.journey).toBeUndefined();
    expect((await a.list()).find((s) => s.name === 'cat')!.journey).toHaveLength(1);
  });

  test('a receiver with journeys off drops trails that arrive', async () => {
    const { a, memes } = await setup();
    const b = lib();
    await run(a, b, [memes.id], { journey: { hop: newHop('shared', 'CA') } }, { hop: newHop('received', 'JP'), keep: false });
    expect((await b.list())[0]!.journey).toBeUndefined();
  });

  test('a collection journeys are off for gets no hop and sends no trail', async () => {
    const { a, quiet } = await setup();
    const b = lib();
    await run(a, b, [quiet.id], { journey: { hop: newHop('shared', 'CA'), quietCollections: [quiet.id] } }, { hop: null, keep: true });
    expect((await b.list())[0]!.journey).toBeUndefined();
    expect((await a.list()).find((s) => s.name === 'dog')!.journey).toHaveLength(1);
  });
});

describe('where the trail does not go', () => {
  test('a backup keeps it, a plain export or a file never carries it, and hostile input is cleaned', async () => {
    const { a } = await (async () => {
      const a = lib();
      const [id] = (await a.add([{ name: 'cat.gif', bytes: fixture('anim.gif') }])).added;
      await appendHop(a, [id!], newHop('made', 'CA'));
      return { a };
    })();
    const kept = unzipSync(await exportBackup(a));
    expect(JSON.parse(strFromU8(kept['stickerkit.json']!)).stickers[0].journey).toHaveLength(1);
    const dropped = unzipSync(await exportBackup(a, { journey: false }));
    expect(strFromU8(dropped['stickerkit.json']!)).not.toContain('journey');
    // The picture file is the stored bytes, untouched: no trail is written into it.
    const stored = (await a.file((await a.list())[0]!.id))!.bytes;
    expect(strFromU8(stored, true)).not.toContain('"place"');

    // A restored backup with a forged trail only keeps the valid hops.
    const forged = unzipSync(await exportBackup(a));
    const m = JSON.parse(strFromU8(forged['stickerkit.json']!));
    m.stickers[0].journey = [{ id: 'abcdefabcdef', kind: 'made', day: 5, place: 'NZ', lat: 1 }, { id: 'x', kind: 'made', day: 5, place: 'NZ' }];
    const bytes = new Uint8Array(Buffer.from(JSON.stringify(m)));
    const b = lib();
    const zipped = (await import('fflate')).zipSync({ ...forged, 'stickerkit.json': bytes });
    await importArchive(b, zipped);
    expect((await b.list())[0]!.journey).toEqual([{ id: 'abcdefabcdef', kind: 'made', day: 5, place: 'NZ' }]);
  });
});

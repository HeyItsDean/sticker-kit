import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test } from 'vitest';
import { Library } from '../src/library';
import { PROTOCOL, buildSummary, runSync, wantedFrom, type Message, type Transport } from '../src/sync';
import { sha256Hex } from '../src/hash';
import { fixture } from './helpers';

let dbCount = 0;
let a: Library;
let b: Library;
let clockA = 1000;
let clockB = 1000;

beforeEach(() => {
  a = new Library({ name: `sync-a-${++dbCount}`, now: () => ++clockA, autoHome: false });
  b = new Library({ name: `sync-b-${dbCount}`, now: () => ++clockB, autoHome: false });
});

/** Two connected ends. Messages are queued, so both sides can send before either reads. */
function link(options: { dropAfterB?: number } = {}): [Transport, Transport] {
  const queues: [Message[], Message[]] = [[], []];
  const waiting: [((m: Message) => void)[], ((m: Message) => void)[]] = [[], []];
  const failing: ((e: Error) => void)[][] = [[], []];
  let closed = false;
  let sentByB = 0;
  const end = (me: 0 | 1): Transport => ({
    async send(m) {
      if (closed) throw new Error('closed');
      if (me === 1 && options.dropAfterB !== undefined && sentByB++ >= options.dropAfterB) {
        closed = true;
        for (const fail of failing.flat()) fail(new Error('connection lost'));
        throw new Error('connection lost');
      }
      const peer = (1 - me) as 0 | 1;
      const next = waiting[peer].shift();
      failing[peer].shift();
      if (next) next(m);
      else queues[peer].push(m);
    },
    receive() {
      const m = queues[me].shift();
      if (m) return Promise.resolve(m);
      if (closed) return Promise.reject(new Error('connection lost'));
      return new Promise((resolve, reject) => {
        waiting[me].push(resolve);
        failing[me].push(reject);
      });
    },
  });
  return [end(0), end(1)];
}

async function sync(skewB = 0) {
  const [ta, tb] = link();
  return Promise.all([runSync(a, ta, () => Date.now()), runSync(b, tb, () => Date.now() + skewB)]);
}

const file = (name: string, source = name) => ({ name, bytes: fixture(source) });
const names = async (lib: Library) => (await lib.list()).map((s) => s.name).sort();

describe('syncing two libraries', () => {
  test('an empty library receives everything, files checked', async () => {
    const { added } = await a.add([file('Cat.gif', 'anim.gif'), file('Dog.png', 'still.png')], { tags: ['pets'] });
    const party = await a.createCollection('Party');
    await a.addToCollection(party.id, added);
    await a.reorderCollection(party.id, [added[1], added[0]]);

    const [, report] = await sync();
    expect(report).toMatchObject({ stickers: 2, collections: 1, memberships: 2, filesReceived: 2 });
    expect(await names(b)).toEqual(['Cat', 'Dog']);
    expect((await b.list({ view: { type: 'collection', id: party.id } })).map((s) => s.name)).toEqual(['Dog', 'Cat']);
    for (const id of added) {
      const got = await b.file(id);
      expect(await sha256Hex(got!.bytes)).toBe(got!.sticker.hash);
    }
  });

  test('lists the stickers the receiving side had never seen, and none on a second sync', async () => {
    const { added } = await a.add([file('Cat.gif', 'anim.gif'), file('Dog.png', 'still.png')]);
    const [first, second] = await sync();
    expect([...second.added].sort()).toEqual([...added].sort());
    expect(first.added).toEqual([]);
    const [, again] = await sync();
    expect(again.added).toEqual([]);
  });

  test('reports each step and counts files as they move', async () => {
    await a.add([file('Cat.gif', 'anim.gif'), file('Dog.png', 'still.png')]);
    const [ta, tb] = link();
    const seen: { phase: string; done?: number; total?: number }[] = [];
    await Promise.all([runSync(a, ta, () => Date.now(), (p) => seen.push(p)), runSync(b, tb)]);
    expect(new Set(seen.map((p) => p.phase))).toEqual(new Set(['hello', 'comparing', 'records', 'merging', 'files-out', 'files-in', 'finishing']));
    const out = seen.filter((p) => p.phase === 'files-out');
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((p) => p.total === 2)).toBe(true);
    expect(Math.max(...out.map((p) => p.done!))).toBe(2);
  });

  test('tells both sides how many bytes are coming, and counts them as they arrive', async () => {
    await a.add([file('Cat.gif', 'anim.gif'), file('Dog.png', 'still.png')]);
    const [ta, tb] = link();
    const seen: { bytesDone?: number; bytesTotal?: number }[] = [];
    await Promise.all([runSync(a, ta), runSync(b, tb, () => Date.now(), (p) => seen.push(p))]);
    const withBytes = seen.filter((p) => p.bytesTotal);
    const final = withBytes[withBytes.length - 1];
    expect(final.bytesTotal).toBe(fixture('anim.gif').length + fixture('still.png').length);
    expect(final.bytesDone).toBe(final.bytesTotal);
  });

  test('a picture that arrives damaged is skipped and fetched by the next sync', async () => {
    const { added } = await a.add([file('Cat.gif', 'anim.gif')]);
    const [ta, tb] = link();
    const damaging: Transport = {
      send: (m) => tb.send(m),
      receive: async () => {
        const m = await tb.receive();
        return m.type === 'file' ? { ...m, bytes: new Uint8Array(m.bytes.length) } : m;
      },
    };
    const [, report] = await Promise.all([runSync(a, ta), runSync(b, damaging)]);
    expect(report).toMatchObject({ filesFailed: 1, filesReceived: 0 });
    expect(await b.file(added[0])).toBeNull();
    const [again] = await sync();
    expect(again).toBeDefined();
    expect((await b.file(added[0]))?.sticker.id).toBe(added[0]);
  });

  test('a connection that drops mid-transfer resumes: what already arrived is not sent again', async () => {
    const names6 = ['anim.gif', 'anim.png', 'anim.webp', 'lossy.webp', 'photo.jpg', 'still.gif'];
    const { added } = await b.add(names6.map((n) => file(n, n)));
    // The side holding the pictures loses its connection partway through sending them.
    const [ta, tb] = link({ dropAfterB: 6 });
    await Promise.allSettled([runSync(a, ta), runSync(b, tb)]);
    const arrived = (await Promise.all(added.map((id) => a.file(id)))).filter(Boolean).length;
    expect(arrived).toBeLessThan(added.length);
    const [again] = await sync();
    // Only the pictures still missing were sent the second time.
    expect(again.filesSent + again.filesReceived).toBe(added.length - arrived);
    for (const id of added) expect(await a.file(id)).not.toBeNull();
  });

  test('changes to different stickers on both sides all survive', async () => {
    const { added } = await a.add([file('One.png', 'still.png'), file('Two.gif', 'anim.gif')]);
    await sync();
    clockB = clockA + 10;
    await a.rename(added[0], 'Uno');
    await b.setFavorite([added[1]], true);
    await sync();
    for (const lib of [a, b]) {
      expect((await lib.db.stickers.get(added[0]))?.name).toBe('Uno');
      expect((await lib.db.stickers.get(added[1]))?.favorite).toBe(true);
    }
  });

  test('the same sticker changed on both sides: the newer edit wins on both', async () => {
    const { added } = await a.add([file('One.png', 'still.png')]);
    await sync();
    await a.rename(added[0], 'From A');
    clockB = clockA + 100;
    await b.rename(added[0], 'From B');
    await sync();
    expect((await a.db.stickers.get(added[0]))?.name).toBe('From B');
    expect((await b.db.stickers.get(added[0]))?.name).toBe('From B');
  });

  test('a delete reaches the other side and an old copy does not bring it back', async () => {
    const { added } = await a.add([file('One.png', 'still.png'), file('Two.gif', 'anim.gif')]);
    await sync();
    await a.remove([added[0]]);
    await sync();
    expect(await names(b)).toEqual(['Two']);
    await sync();
    expect(await names(a)).toEqual(['Two']);
    expect(await names(b)).toEqual(['Two']);
  });

  test('deleting and then undoing syncs as a restore', async () => {
    const { added } = await a.add([file('One.png', 'still.png')]);
    await sync();
    const undo = await a.remove(added);
    await sync();
    expect(await names(b)).toEqual([]);
    await undo();
    await sync();
    expect(await names(b)).toEqual(['One']);
  });

  test('removing from a collection and deleting a collection both sync', async () => {
    const { added } = await a.add([file('One.png', 'still.png'), file('Two.gif', 'anim.gif')]);
    const keep = await a.createCollection('Keep');
    const drop = await a.createCollection('Drop');
    await a.addToCollection(keep.id, added);
    await a.addToCollection(drop.id, added);
    await sync();
    await a.removeFromCollection(keep.id, [added[0]]);
    await a.removeCollection(drop.id);
    await sync();
    expect((await b.collections()).map((c) => [c.name, c.count])).toEqual([['Keep', 1]]);
  });

  test('an edited sticker arrives with its original and recipe', async () => {
    const { added } = await a.add([file('One.png', 'still.png')]);
    const edited = fixture('anim.png');
    const mask = { width: 2, height: 2, runs: new Uint8Array([1, 2, 3]) };
    await a.applyEdit(added[0], { bytes: edited, recipe: { kind: 'picture', edit: { zoom: 2 }, mask } });
    await sync();
    const opened = await b.originalOf(added[0]);
    expect(opened).not.toBeNull();
    expect(opened!.bytes).toEqual(fixture('still.png'));
    const recipe = (await b.db.stickers.get(added[0]))?.recipe;
    expect(recipe?.edit).toEqual({ zoom: 2 });
    expect(Array.from(recipe!.mask!.runs)).toEqual([1, 2, 3]);
    expect((await b.file(added[0]))?.bytes).toEqual(edited);
  });

  test('a file whose bytes do not match its hash is rejected', async () => {
    const { added } = await a.add([file('One.png', 'still.png')]);
    const sticker = (await a.db.stickers.get(added[0]))!;
    await a.db.blobs.put({ hash: sticker.hash, bytes: fixture('still.gif') });
    await sync();
    expect(await b.file(added[0])).toBeNull();
    expect(await b.receiveFile(sticker.hash, fixture('still.gif'))).toBe(false);
  });

  test('running it again changes nothing and sends no files', async () => {
    await a.add([file('One.png', 'still.png')]);
    await sync();
    const [first, second] = await sync();
    expect(first).toMatchObject({ stickers: 0, collections: 0, memberships: 0, filesSent: 0, filesReceived: 0 });
    expect(second).toMatchObject({ stickers: 0, collections: 0, memberships: 0, filesSent: 0, filesReceived: 0 });
  });

  test('an interrupted sync can be run again', async () => {
    await a.add([file('One.png', 'still.png'), file('Two.gif', 'anim.gif')]);
    const [ta, tb] = link({ dropAfterB: 4 });
    const results = await Promise.allSettled([runSync(a, ta), runSync(b, tb)]);
    expect(results.some((r) => r.status === 'rejected')).toBe(true);
    await sync();
    expect(await names(b)).toEqual(['One', 'Two']);
    expect((await missingCount(b))).toBe(0);
  });

  test('a clock a few minutes off still picks the right winner', async () => {
    const { added } = await a.add([file('One.png', 'still.png')]);
    await sync();
    // B's clock runs 5 minutes ahead, but A's edit really is the later one.
    const skew = 5 * 60 * 1000;
    clockB = clockA + skew;
    await b.rename(added[0], 'Older edit on B');
    clockA = clockA + 1000;
    await a.rename(added[0], 'Newer edit on A');
    // At sync time A reads Date.now() and B reads Date.now()+skew, matching what the clocks above stand for.
    const [ta, tb] = link();
    await Promise.all([runSync(a, ta, () => clockA + 1), runSync(b, tb, () => clockA + 1 + skew)]);
    expect((await b.db.stickers.get(added[0]))?.name).toBe('Newer edit on A');
    expect((await a.db.stickers.get(added[0]))?.name).toBe('Newer edit on A');
  });

  test('records that do not look right are ignored', async () => {
    const [ta, tb] = link();
    const bad = runSync(b, tb);
    await ta.receive();
    await ta.send({ type: 'hello', protocol: PROTOCOL, now: Date.now() });
    await ta.receive();
    await ta.send({ type: 'summary', summary: { stickers: [], collections: [], memberships: [] } });
    await ta.receive();
    await ta.send({
      type: 'records',
      records: { stickers: [{ id: 'x', name: 'Bad', hash: 'nothex', tags: [], updatedAt: 5, deletedAt: null } as never], collections: [], memberships: [] },
    });
    await ta.receive();
    await ta.send({ type: 'want', hashes: [] });
    await ta.send({ type: 'done' });
    await bad;
    expect(await b.db.stickers.count()).toBe(0);
  });
});

describe('the same thing on both devices is never duplicated', () => {
  const live = async (lib: Library) => (await lib.list()).map((s) => [s.id, s.name, s.tags]);

  test('the same picture added on both devices becomes one sticker with both sets of tags', async () => {
    const [x] = (await a.add([file('Cat.png', 'still.png')], { tags: ['pets'] })).added;
    const [y] = (await b.add([file('Kitty.png', 'still.png')], { tags: ['funny'] })).added;
    expect(x).not.toBe(y);
    const [first, second] = await sync();
    expect(first.merged).toBe(1);
    expect(second.merged).toBe(1);
    const onA = await live(a);
    expect(onA).toHaveLength(1);
    expect(await live(b)).toEqual(onA);
    expect(onA[0][2]).toEqual(['funny', 'pets']);
    // Only one id survives, the same one on both sides, and its file is there.
    expect(onA[0][0]).toBe(x < y ? x : y);
    expect(await a.file(onA[0][0] as string)).not.toBeNull();
    expect(await b.file(onA[0][0] as string)).not.toBeNull();
  });

  test('a received picture already here is reported as existing, keeps its favourite, and joins the new collection', async () => {
    const [x] = (await a.add([file('Cat.png', 'still.png')])).added;
    await a.db.stickers.update(x, { favorite: true, updatedAt: 5000 });
    const [y] = (await b.add([file('Kitty.png', 'still.png')])).added;
    const pack = await b.createCollection('Cats pack');
    await b.addToCollection(pack.id, [y]);
    const [first] = await sync();
    // A already had it: nothing new to deal, one to say was merged.
    expect(first.added).toEqual([]);
    expect(first.existing).toHaveLength(1);
    const onA = await a.list();
    expect(onA).toHaveLength(1);
    expect(onA[0].favorite).toBe(true);
    expect(await a.collectionsOf(onA[0].id)).toHaveLength(1);
  });

  test('the newer name wins when the two copies were named differently', async () => {
    await a.add([file('Old name.png', 'still.png')]);
    clockB = clockA + 50;
    await b.add([file('New name.png', 'still.png')]);
    await sync();
    expect((await a.list()).map((s) => s.name)).toEqual(['New name']);
    expect((await b.list()).map((s) => s.name)).toEqual(['New name']);
  });

  test('running it again changes nothing', async () => {
    await a.add([file('Cat.png', 'still.png')]);
    await b.add([file('Cat.png', 'still.png')]);
    await sync();
    const before = [await a.db.stickers.toArray(), await b.db.stickers.toArray()];
    const [first, second] = await sync();
    for (const r of [first, second]) expect(r).toMatchObject({ stickers: 0, collections: 0, memberships: 0, merged: 0, filesSent: 0, filesReceived: 0 });
    expect([await a.db.stickers.toArray(), await b.db.stickers.toArray()]).toEqual(before);
  });

  test('collections with the same name become one with all the members', async () => {
    const [cat] = (await a.add([file('Cat.png', 'still.png')])).added;
    const [gif] = (await b.add([file('Gif.gif', 'anim.gif')])).added;
    const mine = await a.createCollection('Party');
    const theirs = await b.createCollection('  party ');
    await a.addToCollection(mine.id, [cat]);
    await b.addToCollection(theirs.id, [gif]);
    await sync();
    for (const lib of [a, b]) {
      const all = await lib.collections();
      expect(all).toHaveLength(1);
      expect(all[0].count).toBe(2);
      expect((await lib.list({ view: { type: 'collection', id: all[0].id } })).map((s) => s.name).sort()).toEqual(['Cat', 'Gif']);
    }
    expect((await a.collections())[0].id).toBe((await b.collections())[0].id);
    const [again] = await sync();
    expect(again).toMatchObject({ stickers: 0, collections: 0, memberships: 0, merged: 0 });
  });

  test('the same picture in the same collection on both devices is a single member', async () => {
    const [x] = (await a.add([file('Cat.png', 'still.png')])).added;
    const [y] = (await b.add([file('Cat.png', 'still.png')])).added;
    const ca = await a.createCollection('Pets');
    const cb = await b.createCollection('Pets');
    await a.addToCollection(ca.id, [x]);
    await b.addToCollection(cb.id, [y]);
    await sync();
    for (const lib of [a, b]) {
      expect(await lib.collections()).toMatchObject([{ name: 'Pets', count: 1 }]);
      expect(await lib.list()).toHaveLength(1);
    }
    expect((await a.db.memberships.toArray().then((m) => m.filter((r) => r.deletedAt === null))).length).toBe(1);
  });

  test('after the merge, ordinary edits and deletes carry on working', async () => {
    const [x] = (await a.add([file('Cat.png', 'still.png')])).added;
    await b.add([file('Cat.png', 'still.png')]);
    await sync();
    const [id] = (await a.list()).map((s) => s.id);
    clockA += 100;
    await a.rename(id, 'Renamed');
    await sync();
    expect((await b.list()).map((s) => s.name)).toEqual(['Renamed']);
    clockB = clockA + 100;
    await b.remove([id]);
    await sync();
    expect(await a.list()).toEqual([]);
    expect(x).toBeTruthy();
  });

  test('a third device that never heard about the merge joins without creating a copy', async () => {
    const c = new Library({ name: `sync-c-${dbCount}`, now: () => ++clockA, autoHome: false });
    await a.add([file('Cat.png', 'still.png')]);
    await b.add([file('Cat.png', 'still.png')]);
    const [cid] = (await c.add([file('Cat.png', 'still.png')], { tags: ['third'] })).added;
    const col = await c.createCollection('Pets');
    await c.addToCollection(col.id, [cid]);
    await sync();
    for (const [x, y] of [[a, c], [b, c], [a, b]] as const) {
      const [ta, tb] = link();
      await Promise.all([runSync(x, ta), runSync(y, tb)]);
    }
    for (const lib of [a, b, c]) {
      expect(await lib.list()).toHaveLength(1);
      expect((await lib.list())[0].tags).toEqual(['third']);
      expect(await lib.collections()).toMatchObject([{ name: 'Pets', count: 1 }]);
    }
    expect((await a.list())[0].id).toBe((await c.list())[0].id);
  });

  test('adding the same picture again later reuses the one sticker', async () => {
    await a.add([file('Cat.png', 'still.png')]);
    await b.add([file('Cat.png', 'still.png')]);
    await sync();
    const report = await b.add([file('Cat again.png', 'still.png')]);
    expect(report.existing).toHaveLength(1);
    expect(await b.list()).toHaveLength(1);
  });

  test('an edit of a picture stays separate from an untouched copy of the same original', async () => {
    const [x] = (await a.add([file('Cat.png', 'still.png')])).added;
    await a.applyEdit(x, { bytes: fixture('anim.png'), recipe: { kind: 'picture', edit: {} } });
    await b.add([file('Cat.png', 'still.png')]);
    await sync();
    expect(await a.list()).toHaveLength(2);
    expect(await b.list()).toHaveLength(2);
  });
});

async function missingCount(lib: Library) {
  const { missingHashes } = await import('../src/sync');
  return (await missingHashes(lib)).length;
}

describe('wantedFrom', () => {
  test('sends what is missing or newer, adjusted for clock difference, and nothing on a tie', () => {
    const mine = [{ key: 'a', at: 10 }, { key: 'b', at: 10 }, { key: 'c', at: 10 }, { key: 'd', at: 10 }];
    const theirs = [{ key: 'b', at: 5 }, { key: 'c', at: 10 }, { key: 'd', at: 15 }];
    expect(wantedFrom(mine, theirs)).toEqual(['a', 'b']);
    // Their clock is 6 ahead, so their 15 is really 9 on ours and ours is newer.
    expect(wantedFrom(mine, theirs, 6)).toEqual(['a', 'b', 'c', 'd']);
  });

  test('a summary lists every record, deleted ones included', async () => {
    const { added } = await a.add([file('One.png', 'still.png')]);
    await a.remove(added);
    expect((await buildSummary(a)).stickers).toHaveLength(1);
  });
});

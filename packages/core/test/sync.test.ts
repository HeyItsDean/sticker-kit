import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test } from 'vitest';
import { Library } from '../src/library';
import { buildSummary, runSync, wantedFrom, type Message, type Transport } from '../src/sync';
import { sha256Hex } from '../src/hash';
import { fixture } from './helpers';

let dbCount = 0;
let a: Library;
let b: Library;
let clockA = 1000;
let clockB = 1000;

beforeEach(() => {
  a = new Library({ name: `sync-a-${++dbCount}`, now: () => ++clockA });
  b = new Library({ name: `sync-b-${dbCount}`, now: () => ++clockB });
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
    await ta.send({ type: 'hello', protocol: 1, now: Date.now() });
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

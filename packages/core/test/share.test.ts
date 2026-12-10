import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { Library } from '../src/library';
import { receiveCollections, sendCollections } from '../src/share';
import type { Message, Transport } from '../src/sync';
import { fixture } from './helpers';

let n = 0;
const lib = () => new Library({ name: `share-${++n}` });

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

async function sender() {
  const a = lib();
  const [cat, dog] = (await a.add([{ name: 'cat.gif', bytes: fixture('anim.gif') }, { name: 'dog.png', bytes: fixture('still.png') }])).added;
  const memes = await a.createCollection('Memes');
  await a.addToCollection(memes.id, [cat]);
  const other = await a.createCollection('Other');
  await a.addToCollection(other.id, [dog]);
  return { a, memes };
}

describe('one-time send', () => {
  test('sends only the chosen collection once accepted', async () => {
    const { a, memes } = await sender();
    const b = lib();
    const [x, y] = pair();
    const [sent, got] = await Promise.all([sendCollections(a, x, [memes.id]), receiveCollections(b, y, async (o) => o.names.join() === 'Memes')]);
    expect(sent.accepted).toBe(true);
    expect(got?.report.added).toHaveLength(1);
    expect((await b.collections()).map((c) => c.name)).toEqual(['Memes']);
    expect(await b.list()).toHaveLength(1);
  });

  test('declining moves nothing, and receiving again adds no duplicates', async () => {
    const { a, memes } = await sender();
    const b = lib();
    let [x, y] = pair();
    const [sent, got] = await Promise.all([sendCollections(a, x, [memes.id]), receiveCollections(b, y, async () => false)]);
    expect(sent.accepted).toBe(false);
    expect(got).toBeNull();
    expect(await b.list()).toHaveLength(0);
    for (let i = 0; i < 2; i++) {
      [x, y] = pair();
      await Promise.all([sendCollections(a, x, [memes.id]), receiveCollections(b, y, async () => true)]);
    }
    expect(await b.list()).toHaveLength(1);
    expect(await b.collections()).toHaveLength(1);
  });
});

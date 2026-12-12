import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { Library, runSync } from '@stickerkit/core';
import { fixture } from '../../core/test/helpers';
import type { Message } from '@stickerkit/core';
import { BAD_CODE, STEP_STUCK, WINDOW, openBleLink, type BleAdapter, type BlePort, type BleRole } from '../src/sync/ble';

const CODE = 'ABCDEFGHJK';
const OTHER = 'ZZZZZ22222';

/** Two ends of a Bluetooth link: packets are copied, delivered later, and never bigger than `max`. */
function ports(max: number, spy: (from: 'host' | 'join', packet: Uint8Array) => void = () => undefined): { host: BlePort; join: BlePort } {
  const make = (name: 'host' | 'join', maxPacket: number | null) => {
    let handler: ((p: Uint8Array) => void) | null = null;
    const held: Uint8Array[] = [];
    const closers: (() => void)[] = [];
    let peer: ReturnType<typeof make>;
    const self = {
      port: {
        maxPacket,
        async write(packet: Uint8Array) {
          if (packet.length > max) throw new Error(`packet of ${packet.length} is bigger than the link allows (${max})`);
          spy(name, packet);
          const copy = new Uint8Array(packet);
          setTimeout(() => peer.deliver(copy), 0);
        },
        onPacket(h: (p: Uint8Array) => void) {
          handler = h;
          for (const p of held.splice(0)) h(p);
        },
        onClose: (h: () => void) => void closers.push(h),
        async close() {
          closers.splice(0).forEach((h) => h());
          peer.remoteClosed();
        },
      } satisfies BlePort,
      deliver(p: Uint8Array) {
        if (handler) handler(p);
        else held.push(p);
      },
      remoteClosed: () => closers.splice(0).forEach((h) => h()),
      setPeer: (p: ReturnType<typeof make>) => void (peer = p),
    };
    return self;
  };
  // Only the device that waits knows the link size, like the real thing.
  const host = make('host', max);
  const join = make('join', null);
  host.setPeer(join);
  join.setPeer(host);
  return { host: host.port, join: join.port };
}

function adapters(queue: { host: BlePort; join: BlePort }[]): { host: BleAdapter; join: BleAdapter } {
  const hostPorts: BlePort[] = queue.map((q) => q.host);
  const joinPorts: BlePort[] = queue.map((q) => q.join);
  return {
    host: { roles: { host: true, join: false }, connect: async () => hostPorts.shift() ?? new Promise<BlePort>(() => undefined) },
    join: { roles: { host: false, join: true }, connect: async () => joinPorts.shift()! },
  };
}

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

describe('Bluetooth link', () => {
  test('carries control messages and big files in both directions, in order, in small packets', async () => {
    const sizes: number[] = [];
    const { host, join } = adapters([ports(100, (_, p) => sizes.push(p.length))]);
    const [a, b] = await Promise.all([
      openBleLink({ adapter: host, role: 'host', code: CODE }),
      openBleLink({ adapter: join, role: 'join', code: CODE }),
    ]);
    const file = bytes(50_000);
    await Promise.all([
      (async () => {
        await a.transport.send({ type: 'hello', protocol: 2, now: 1 });
        await a.transport.send({ type: 'file', hash: 'a'.repeat(64), bytes: file });
        await a.transport.send({ type: 'done' });
      })(),
      b.transport.send({ type: 'want', hashes: ['x'] }),
    ]);
    const got: Message[] = [await b.transport.receive(), await b.transport.receive(), await b.transport.receive()];
    expect(got.map((m) => m.type)).toEqual(['hello', 'file', 'done']);
    expect((got[1] as Extract<Message, { type: 'file' }>).bytes).toEqual(file);
    expect(await a.transport.receive()).toEqual({ type: 'want', hashes: ['x'] });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(100);
    await Promise.all([a.close(), b.close()]);
  });

  test('messages sent at the same moment arrive whole and in the order they were sent', async () => {
    const { host, join } = adapters([ports(100)]);
    const [a, b] = await Promise.all([openBleLink({ adapter: host, role: 'host', code: CODE }), openBleLink({ adapter: join, role: 'join', code: CODE })]);
    const file = bytes(400_000);
    // A big message first, then small ones started before it has finished: they must not overtake or interleave with it.
    const sending = [
      a.transport.send({ type: 'file', hash: 'c'.repeat(64), bytes: file }),
      a.transport.send({ type: 'want', hashes: ['1'] }),
      a.transport.send({ type: 'want', hashes: ['2'] }),
      a.transport.send({ type: 'done' }),
    ];
    const got: Message[] = [];
    for (let i = 0; i < 4; i++) got.push(await b.transport.receive());
    await Promise.all(sending);
    expect(got.map((m) => m.type)).toEqual(['file', 'want', 'want', 'done']);
    expect((got[0] as Extract<Message, { type: 'file' }>).bytes).toEqual(file);
    await Promise.all([a.close(), b.close()]);
  });

  test('never has more packets in flight than the window allows', async () => {
    let sentByHost = 0;
    let acked = 0;
    let worst = 0;
    const link = ports(60, (from, p) => {
      if (from === 'host' && p[0] === 2) worst = Math.max(worst, ++sentByHost - acked);
      if (from === 'join' && p[0] === 3) acked = new DataView(p.buffer, p.byteOffset).getUint32(1);
    });
    const { host, join } = adapters([link]);
    const [a, b] = await Promise.all([openBleLink({ adapter: host, role: 'host', code: CODE }), openBleLink({ adapter: join, role: 'join', code: CODE })]);
    await a.transport.send({ type: 'file', hash: 'b'.repeat(64), bytes: bytes(40_000) });
    expect(((await b.transport.receive()) as Extract<Message, { type: 'file' }>).bytes.length).toBe(40_000);
    expect(worst).toBeLessThanOrEqual(WINDOW + 1);
    expect(worst).toBeGreaterThan(8);
  });

  test('the wrong code is refused on both sides, and the host keeps waiting for the right device', async () => {
    const { host, join } = adapters([ports(100), ports(100)]);
    const logs: string[] = [];
    const hosting = openBleLink({ adapter: host, role: 'host', code: CODE, log: (t) => logs.push(t) });
    await expect(openBleLink({ adapter: join, role: 'join', code: OTHER })).rejects.toThrow(BAD_CODE);
    const [a, b] = await Promise.all([hosting, openBleLink({ adapter: join, role: 'join', code: CODE })]);
    expect(logs.some((l) => /different code/.test(l))).toBe(true);
    await a.transport.send({ type: 'done' });
    expect(await b.transport.receive()).toEqual({ type: 'done' });
  });

  test('losing the link ends the sync with a clear message instead of hanging', async () => {
    const { host, join } = adapters([ports(100)]);
    const [a, b] = await Promise.all([openBleLink({ adapter: host, role: 'host', code: CODE }), openBleLink({ adapter: join, role: 'join', code: CODE })]);
    const waiting = b.transport.receive();
    await a.close();
    await expect(waiting).rejects.toThrow(/disconnected/);
  });

  test('a device that cannot take the role says so', async () => {
    const adapter: BleAdapter = { roles: { host: false, join: true }, connect: async () => { throw new Error('unused'); } };
    await expect(openBleLink({ adapter, role: 'host' as BleRole, code: CODE })).rejects.toThrow(/cannot wait/);
  });

  test('a whole library sync runs over it, same as over the internet', async () => {
    const a = new Library({ name: 'ble-a' });
    const b = new Library({ name: 'ble-b' });
    const { added } = await a.add(['anim.gif', 'still.gif', 'photo.jpg'].map((n) => ({ name: n, bytes: fixture(n) })));
    const { host, join } = adapters([ports(120)]);
    const [x, y] = await Promise.all([openBleLink({ adapter: host, role: 'host', code: CODE }), openBleLink({ adapter: join, role: 'join', code: CODE })]);
    const [ra, rb] = await Promise.all([runSync(a, x.transport), runSync(b, y.transport)]);
    expect(ra.filesSent).toBe(3);
    expect(rb.filesReceived).toBe(3);
    for (const id of added) expect(await b.file(id)).not.toBeNull();
    await Promise.all([x.close(), y.close()]);
  });
});

describe('Bluetooth quick connect tag', () => {
  test('is the same on both devices, short, and does not reveal the code', async () => {
    const { codeTag } = await import('../src/sync/ble');
    const tag = await codeTag(CODE);
    expect(tag).toMatch(/^[0-9a-f]{8}$/);
    expect(await codeTag(CODE)).toBe(tag);
    expect(await codeTag(OTHER)).not.toBe(tag);
  });
});

describe('a Bluetooth link that is up but silent', () => {
  test('the joiner says so within the step time instead of waiting for minutes', async () => {
    const { join } = ports(100);
    const adapter: BleAdapter = { roles: { host: false, join: true }, connect: async () => join };
    const started = Date.now();
    await expect(openBleLink({ adapter, role: 'join', code: CODE, stepMs: 60 })).rejects.toThrow(STEP_STUCK);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  test('a host that hears nothing from a stranger keeps waiting, then gives up at its own deadline', async () => {
    const { host } = ports(100);
    let calls = 0;
    const adapter: BleAdapter = { roles: { host: true, join: false }, connect: async (_role, { signal }) => (calls++ === 0 ? host : new Promise<BlePort>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('Cancelled'))))) };
    const lines: string[] = [];
    await expect(openBleLink({ adapter, role: 'host', code: CODE, stepMs: 40, timeoutMs: 400, log: (t) => lines.push(t) })).rejects.toThrow(/No other device connected over Bluetooth in time/);
    expect(lines.join('\n')).toMatch(/did not answer. Still waiting/);
  });
});

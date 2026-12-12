import { describe, expect, test } from 'vitest';
import type { Message } from '@stickerkit/core';
import { makeCode, normalizeCode, roomName } from '../src/sync/code';
import { decodeMessage, describeConnection, encodeMessage, openLink, roomTransport, type JoinRoom, type RoomLike } from '../src/sync/link';

/** Two rooms wired together like two devices that found each other. */
function pair() {
  const handlers: { message: ((d: Uint8Array) => void)[]; join: (() => void)[]; leave: (() => void)[] }[] = [
    { message: [], join: [], leave: [] },
    { message: [], join: [], leave: [] },
  ];
  const make = (me: 0 | 1): RoomLike => ({
    makeAction: () => ({
      send: async (data) => {
        // Delivered as a copy, like the real wire.
        const copy = new Uint8Array(data);
        queueMicrotask(() => handlers[1 - me].message.forEach((h) => h(copy)));
      },
      onMessage: (h) => void handlers[me].message.push(h),
    }),
    onPeerJoin: (h) => void handlers[me].join.push(h),
    onPeerLeave: (h) => void handlers[me].leave.push(h),
    leave: async () => handlers[1 - me].leave.forEach((h) => h()),
  });
  return {
    rooms: [make(0), make(1)] as const,
    meet: () => handlers.forEach((h) => h.join.forEach((j) => j())),
    handlers,
  };
}

describe('pairing codes', () => {
  test('are 10 clear letters, shown in two groups, and typed back in any case', () => {
    const code = makeCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    expect(normalizeCode(code.toLowerCase().replace('-', ' '))).toBe(code.replace('-', ''));
  });

  test('anything else is refused', () => {
    expect(normalizeCode('')).toBeNull();
    expect(normalizeCode('ABCDE-FGHJ')).toBeNull();
    expect(normalizeCode('ABCDE-FGHJ0')).toBeNull();
  });

  test('the room name hides the code and is the same on both devices', async () => {
    const a = await roomName('ABCDEFGHJK');
    expect(a).toBe(await roomName('ABCDEFGHJK'));
    expect(a).not.toContain('ABCDE');
    expect(a).not.toBe(await roomName('ABCDEFGHJL'));
  });
});

describe('message framing', () => {
  test('control messages and files survive the round trip', () => {
    const messages: Message[] = [
      { type: 'hello', protocol: 1, now: 5 },
      { type: 'want', hashes: ['a'.repeat(64)] },
      { type: 'file', hash: 'b'.repeat(64), bytes: new Uint8Array([1, 2, 3, 255]) },
      { type: 'done' },
    ];
    for (const message of messages) expect(decodeMessage(encodeMessage(message))).toEqual(message);
  });

  test('a cut-off frame is refused', () => {
    expect(() => decodeMessage(encodeMessage({ type: 'done' }).subarray(0, 6))).toThrow();
  });
});

describe('opening a link', () => {
  test('both devices get a working transport once they meet', async () => {
    const { rooms, meet } = pair();
    let n = 0;
    const join: JoinRoom = async () => rooms[n++ as 0 | 1];
    const code = makeCode();
    const first = openLink(code, { join });
    const second = openLink(code, { join });
    await new Promise((r) => setTimeout(r, 20));
    meet();
    const [a, b] = await Promise.all([first, second]);
    await a.transport.send({ type: 'hello', protocol: 1, now: 1 });
    expect(await b.transport.receive()).toEqual({ type: 'hello', protocol: 1, now: 1 });
    await b.transport.send({ type: 'file', hash: 'c'.repeat(64), bytes: new Uint8Array([9, 8]) });
    expect(await a.transport.receive()).toMatchObject({ type: 'file', bytes: new Uint8Array([9, 8]) });
  });

  test('gives up with a clear message when nobody joins', async () => {
    const { rooms } = pair();
    await expect(openLink(makeCode(), { join: async () => rooms[0], timeoutMs: 20 })).rejects.toThrow(/No other device/);
  });

  test('losing the other device ends a waiting receive', async () => {
    const { rooms, meet } = pair();
    let n = 0;
    const join: JoinRoom = async () => rooms[n++ as 0 | 1];
    const code = makeCode();
    const [a, b] = await Promise.all([openLink(code, { join }), openLink(code, { join }), new Promise((r) => setTimeout(r, 20)).then(meet)]).then((r) => [r[0], r[1]]);
    const waiting = a.transport.receive();
    await b.close();
    await expect(waiting).rejects.toThrow(/disconnected/);
    await expect(a.transport.send({ type: 'done' })).rejects.toThrow(/disconnected/);
  });

  test('refuses a code that is not one', async () => {
    await expect(openLink('nope', { join: async () => pair().rooms[0] })).rejects.toThrow(/not a pairing code/);
  });
});

describe('roomTransport', () => {
  test('messages come out in the order they went in', async () => {
    const { rooms } = pair();
    const a = roomTransport(rooms[0]);
    const b = roomTransport(rooms[1]);
    for (let i = 0; i < 5; i++) await a.send({ type: 'want', hashes: [String(i)] });
    for (let i = 0; i < 5; i++) expect(await b.receive()).toEqual({ type: 'want', hashes: [String(i)] });
  });

  test('silence while the page is in the background is not a stall, and coming back starts the count again', async () => {
    const { rooms } = pair();
    let hidden = true;
    let show: () => void = () => undefined;
    const visibility = { hidden: () => hidden, onVisible: (cb: () => void) => ((show = cb), () => undefined) };
    const b = roomTransport(rooms[1], { stallMs: 30, visibility });
    const waiting = b.receive();
    const outcome = Promise.race([waiting.then(() => 'arrived', (e: Error) => e.message), new Promise((r) => setTimeout(() => r('still waiting'), 120))]);
    expect(await outcome).toBe('still waiting');
    hidden = false;
    show();
    await expect(waiting).rejects.toThrow(/Nothing has arrived/);
  });
});

import jsQR from 'jsqr';
import { encode } from 'uqr';
import { codeFromPayload, pairingPayload } from '../src/sync/code';
import { qrImage } from '../src/sync/qr';

describe('the pairing QR code', () => {
  test('carries the code, and only our own codes are accepted', () => {
    const code = makeCode().replace('-', '');
    expect(codeFromPayload(pairingPayload(code))).toBe(code);
    expect(codeFromPayload(code)).toBeNull();
    expect(codeFromPayload('https://example.com')).toBeNull();
    expect(codeFromPayload('stickerkit-pair:short')).toBeNull();
  });

  test('can be read back from a picture of it', () => {
    const text = pairingPayload(makeCode().replace('-', ''));
    const { data: modules, size } = encode(text, { ecc: 'M', border: 2 });
    const scale = 6;
    const width = size * scale;
    const pixels = new Uint8ClampedArray(width * width * 4);
    for (let y = 0; y < width; y++)
      for (let x = 0; x < width; x++) {
        const dark = modules[Math.floor(y / scale)][Math.floor(x / scale)];
        pixels.set([dark ? 17 : 255, dark ? 17 : 255, dark ? 17 : 255, 255], (y * width + x) * 4);
      }
    expect(jsQR(pixels, width, width)?.data).toBe(text);
  });

  test('is shown as an image the page can display', () => {
    expect(qrImage('hello')).toMatch(/^data:image\/svg\+xml/);
  });
});

describe('stuck and failing connections', () => {
  test('a silent other device ends the wait with a readable message', async () => {
    const { rooms } = pair();
    const transport = roomTransport(rooms[0], { stallMs: 30 });
    await expect(transport.receive()).rejects.toThrow(/Nothing has arrived/);
  });

  test('connection errors from the room are logged in plain words', async () => {
    const { rooms, meet } = pair();
    let report: (e: { code: string }) => void = () => undefined;
    const room: RoomLike = { ...rooms[0], onError: (h) => void (report = h) };
    const lines: string[] = [];
    const opening = openLink('ABCDEFGHJK', { join: async () => room, timeoutMs: 1000, log: (t) => lines.push(t) });
    await new Promise((r) => setTimeout(r, 5));
    report({ code: 'peer-connect-failed' });
    meet();
    await opening;
    expect(lines.join('\n')).toMatch(/could not open a direct connection/);
  });

  test('closing after a finished sync waits for the other device to leave', async () => {
    const { rooms, meet, handlers } = pair();
    setTimeout(meet, 10);
    const link = await openLink('ABCDEFGHJK', { join: async () => rooms[0] });
    const closing = link.close(500);
    setTimeout(() => handlers[0].leave.forEach((h) => h()), 20);
    const started = Date.now();
    await closing;
    expect(Date.now() - started).toBeLessThan(400);
  });
});

describe('a connection that opens but carries nothing', () => {
  test('fails fast with a plain message and explains the route in the log', async () => {
    const { rooms } = pair();
    const lines: string[] = [];
    const transport = roomTransport(rooms[0], { stallMs: 5000, firstMs: 30, log: (t) => lines.push(t), explain: async () => ['Route: this device host (udp), other device host'] });
    await expect(transport.receive()).rejects.toThrow(/Connected, but nothing came through/);
    await new Promise((r) => setTimeout(r, 5));
    expect(lines.join('\n')).toMatch(/Route: this device host/);
  });

  test('is off unless asked for, so a wait on a person is not cut short', async () => {
    const { rooms } = pair();
    const transport = roomTransport(rooms[0], { stallMs: 5000 });
    const result = await Promise.race([transport.receive().then(() => 'got', () => 'failed'), new Promise((r) => setTimeout(() => r('still waiting'), 120))]);
    expect(result).toBe('still waiting');
    transport.stop();
  });

  test('stops watching once the other device has spoken', async () => {
    const { rooms, handlers } = pair();
    const transport = roomTransport(rooms[0], { stallMs: 5000, firstMs: 40 });
    handlers[0].message.forEach((h) => h(encodeMessage({ type: 'done' })));
    await transport.receive();
    const second = await Promise.race([transport.receive().then(() => 'got', () => 'failed'), new Promise((r) => setTimeout(() => r('still waiting'), 150))]);
    expect(second).toBe('still waiting');
    transport.stop();
  });

  test('describes the route a connection settled on', async () => {
    const stats = new Map<string, any>([
      ['t', { id: 't', type: 'transport', selectedCandidatePairId: 'p' }],
      ['p', { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r', bytesSent: 10, bytesReceived: 0 }],
      ['l', { id: 'l', type: 'local-candidate', candidateType: 'srflx', protocol: 'udp' }],
      ['r', { id: 'r', type: 'remote-candidate', candidateType: 'relay' }],
      ['d', { id: 'd', type: 'data-channel', label: 'sync', state: 'open', messagesSent: 3, messagesReceived: 0 }],
    ]);
    const connection = { connectionState: 'connected', iceConnectionState: 'connected', signalingState: 'stable', sctp: { state: 'connected', maxMessageSize: 262144 }, getStats: async () => stats } as unknown as RTCPeerConnection;
    const room = { ...pair().rooms[0], getPeers: () => ({ a: { connection } }) } as RoomLike;
    const text = (await describeConnection(room)).join('\n');
    expect(text).toMatch(/Connection connected, ice connected/);
    expect(text).toMatch(/this device srflx \(udp\), other device relay; sent 10 B, received 0 B/);
    expect(text).toMatch(/Channel sync: open, 3 messages out, 0 in/);
    expect(await describeConnection(pair().rooms[0])).toEqual(['No peer connection to inspect']);
  });
});

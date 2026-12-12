import { sha256Hex } from '@stickerkit/core';
import { normalizeCode } from './code';
import { WAIT_MS, roomTransport, type Link, type LinkLog, type RoomLike, type Visibility } from './link';

// Bluetooth as a second way to reach the other device, for when the internet route (WebRTC) cannot connect. It
// carries the very same messages, so the sync logic neither knows nor cares which road it is on.
//
// Bluetooth Low Energy moves small packets between a "peripheral" (waits to be found; here the device showing the
// pairing code) and a "central" (looks for it and connects; the device where the code is typed). This file turns that
// into a reliable, private, in-order channel:
//
//   1. both sides exchange a random nonce (HELLO),
//   2. a key is made from the pairing code and both nonces (PBKDF2, so the code never travels and a stranger who
//      connects first, or listens in, learns nothing),
//   3. each message is encrypted (AES-GCM) and cut into packets that fit the link,
//   4. the receiver acknowledges as it goes so the sender never floods a slow link.
//
// What a particular platform must supply is only a BlePort: write one packet, hear packets, hear the link close.

export const BLE_SERVICE = 'f5c0a8e0-6b3a-4c52-9a51-5b1c8c6e2d01';
/** The central writes here (without response). */
export const BLE_RX = 'f5c0a8e0-6b3a-4c52-9a51-5b1c8c6e2d02';
/** The peripheral notifies here. */
export const BLE_TX = 'f5c0a8e0-6b3a-4c52-9a51-5b1c8c6e2d03';

/** 4 bytes (8 hex digits) made from the code: advertised by the host so a joining phone finds exactly that device. */
export async function codeTag(plainCode: string): Promise<string> {
  return (await sha256Hex(new TextEncoder().encode(`sticker-kit ble tag v1 ${plainCode}`))).slice(0, 8);
}

export type BleRole = 'host' | 'join';

export interface BlePort {
  /** The most bytes one write can carry (the link's MTU minus 3), or null when the platform does not say. */
  maxPacket: number | null;
  write(packet: Uint8Array): Promise<void>;
  /** Packets that arrive before a handler is set are held, then delivered. */
  onPacket(handler: (packet: Uint8Array) => void): void;
  onClose(handler: () => void): void;
  close(): Promise<void>;
}

/** What one platform can do. Absent roles are hidden in the UI rather than failing later. */
export interface BleAdapter {
  roles: Record<BleRole, boolean>;
  /** The device-picker only opens from a tap (browsers). A scanned code then has to wait for one. */
  needsTap?: boolean;
  /**
   * `host`: advertises and resolves when something connects. `join`: finds the device (asking the person to pick,
   * where the platform insists) and resolves once connected. `reuse` asks to reconnect to the device used last.
   */
  connect(role: BleRole, options: { signal?: AbortSignal; log?: LinkLog; reuse?: boolean; tag?: string }): Promise<BlePort>;
}

const HELLO = 1;
const DATA = 2;
const ACK = 3;
const LAST = 1;
const HEADER = 4;
const NONCE = 16;
/** Packets that may be on the way without being acknowledged. */
export const WINDOW = 48;
const ACK_EVERY = 16;
const MAX_PACKET = 240;
const MAX_MESSAGE = 64 * 1024 * 1024;
const FALLBACK_PACKET = 20;
/** Each setup step after the Bluetooth link is up (hello, code check) should take seconds, not minutes. */
export const STEP_MS = 20 * 1000;
const PBKDF2_ITERATIONS = 100_000;
const AUTH_TEXT = 'sticker-kit bluetooth ok';
export const STEP_STUCK = 'Bluetooth connected, but the other device did not answer. Keep both devices close with Sticker Kit open on both, then try again.';
export const LOST = 'The other device disconnected before the sync finished. Try again.';
export const BAD_CODE = 'The other device did not accept the code. Check that both show the same code.';

/** `work` must finish within `ms`, or this rejects with `message` (the work is left to be cleaned up with the link). */
function within<T>(ms: number, message: string, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)));
  work.catch(() => undefined);
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const bytes = (view: Uint8Array) => view as Uint8Array<ArrayBuffer>;

async function deriveKey(code: string, host: Uint8Array, join: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', bytes(utf8(code)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: bytes(concat(utf8('sticker-kit ble v1'), host, join)), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** 12 bytes: which way the message goes, then a count. Each key/direction/count is used once. */
function iv(direction: number, counter: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12);
  out[0] = direction;
  new DataView(out.buffer).setUint32(8, counter);
  return out;
}

/** An open Bluetooth link with the handshake done: whole messages in, whole messages out. */
class Channel {
  private sent = 0;
  private acked = 0;
  private received = 0;
  private ackedBack = 0;
  private nextSeq = 0;
  private pieces: Uint8Array[] = [];
  private pending = 0;
  private writes: Promise<unknown> = Promise.resolve();
  private chain: Promise<unknown> = Promise.resolve();
  private outgoing: Promise<unknown> = Promise.resolve();
  private windowWaiters: (() => void)[] = [];
  private outCount = 0;
  private inCount = 0;
  failure: Error | null = null;
  private handler: ((frame: Uint8Array) => void) | null = null;
  private held: Uint8Array[] = [];
  onProgress: () => void = () => undefined;
  onFail: (error: Error) => void = () => undefined;

  constructor(
    private readonly port: BlePort,
    private readonly key: CryptoKey,
    private readonly packetSize: number,
    private readonly out: number,
    private readonly inn: number,
  ) {}

  /** Sets who gets each whole message. Messages that came in while nobody was listening are delivered first. */
  listen(handler: ((frame: Uint8Array) => void) | null) {
    this.handler = handler;
    if (handler) for (const frame of this.held.splice(0)) handler(frame);
  }

  fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    for (const wake of this.windowWaiters.splice(0)) wake();
    this.onFail(error);
  }

  /** Raw packet from the port. Never throws: a broken packet fails the link instead. */
  hear(packet: Uint8Array) {
    try {
      this.onProgress();
      if (packet[0] === ACK && packet.length >= 5) {
        this.acked = Math.max(this.acked, new DataView(packet.buffer, packet.byteOffset, packet.byteLength).getUint32(1));
        for (const wake of this.windowWaiters.splice(0)) wake();
      } else if (packet[0] === DATA && packet.length >= HEADER) {
        const seq = (packet[2] << 8) | packet[3];
        if (seq !== (this.nextSeq & 0xffff)) throw new Error('Bluetooth packets arrived out of order');
        this.nextSeq++;
        this.received++;
        this.pending += packet.length - HEADER;
        if (this.pending > MAX_MESSAGE) throw new Error('Message too large for Bluetooth');
        this.pieces.push(packet.slice(HEADER));
        const last = (packet[1] & LAST) !== 0;
        if (last || this.received - this.ackedBack >= ACK_EVERY) this.acknowledge();
        if (last) {
          const whole = concat(...this.pieces);
          this.pieces = [];
          this.pending = 0;
          this.chain = this.chain.then(() => this.open(whole));
        }
      }
    } catch (error) {
      this.fail(error as Error);
    }
  }

  private async open(cipher: Uint8Array) {
    if (this.failure) return;
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv(this.inn, this.inCount++) }, this.key, bytes(cipher));
      const frame = new Uint8Array(plain);
      if (this.handler) this.handler(frame);
      else this.held.push(frame);
    } catch {
      this.fail(new Error(BAD_CODE));
    }
  }

  private acknowledge() {
    this.ackedBack = this.received;
    const packet = new Uint8Array(5);
    packet[0] = ACK;
    new DataView(packet.buffer).setUint32(1, this.received);
    this.write(packet);
  }

  private write(packet: Uint8Array): Promise<void> {
    const next = this.writes.then(() => (this.failure ? undefined : this.port.write(packet)));
    this.writes = next.catch((error) => this.fail(error as Error));
    return next.catch(() => undefined);
  }

  /**
   * Messages go out one at a time, in the order they were asked for. Encrypting takes longer for big messages, and
   * packets of two messages must not mix, so a second send waits for the first (the receiver counts messages in order
   * and joins packets into whole messages).
   */
  send(frame: Uint8Array): Promise<void> {
    const turn = this.outgoing.then(() => this.sendNow(frame));
    this.outgoing = turn.catch(() => undefined);
    return turn;
  }

  /** Encrypts, cuts into packets and sends, pausing whenever too many are unacknowledged. */
  private async sendNow(frame: Uint8Array): Promise<void> {
    if (this.failure) throw this.failure;
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv(this.out, this.outCount++) }, this.key, bytes(frame)));
    const room = this.packetSize - HEADER;
    for (let at = 0; at < cipher.length || at === 0; at += room) {
      while (this.sent - this.acked >= WINDOW) {
        if (this.failure) throw this.failure;
        await new Promise<void>((resolve) => this.windowWaiters.push(resolve));
      }
      if (this.failure) throw this.failure;
      const part = cipher.subarray(at, at + room);
      const packet = new Uint8Array(HEADER + part.length);
      packet[0] = DATA;
      packet[1] = at + room >= cipher.length ? LAST : 0;
      packet[2] = (this.sent >> 8) & 0xff;
      packet[3] = this.sent & 0xff;
      packet.set(part, HEADER);
      this.sent++;
      await this.write(packet);
      if (this.failure) throw this.failure;
    }
  }
}

/** Exchanges nonces and works out the packet size. Packets that arrive after HELLO are kept in `early`. */
async function greet(port: BlePort, role: BleRole, signal?: AbortSignal) {
  const mine = crypto.getRandomValues(new Uint8Array(NONCE));
  const hello = (chunk: number) => {
    const packet = new Uint8Array(3 + NONCE);
    packet[0] = HELLO;
    new DataView(packet.buffer).setUint16(1, chunk);
    packet.set(mine, 3);
    return packet;
  };
  let heard: (hello: { chunk: number; nonce: Uint8Array }) => void = () => undefined;
  const theirsPromise = new Promise<{ chunk: number; nonce: Uint8Array }>((resolve) => (heard = resolve));
  const early: Uint8Array[] = [];
  port.onPacket((packet) => {
    if (packet[0] === HELLO && packet.length >= 3 + NONCE) {
      const chunk = new DataView(packet.buffer, packet.byteOffset, packet.byteLength).getUint16(1);
      heard({ chunk, nonce: packet.slice(3, 3 + NONCE) });
    } else early.push(packet);
  });
  const closed = new Promise<never>((_, reject) => port.onClose(() => reject(new Error('The Bluetooth connection closed'))));
  const aborted = new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true }));
  closed.catch(() => undefined);
  aborted.catch(() => undefined);

  const size = Math.min(MAX_PACKET, port.maxPacket ?? FALLBACK_PACKET);
  // The central speaks first (it has just subscribed). The peripheral answers and says how big a packet may be.
  if (role === 'join') await port.write(hello(0));
  const theirs = await Promise.race([theirsPromise, closed, aborted]);
  if (role === 'host') await port.write(hello(size));
  const packetSize = Math.max(FALLBACK_PACKET, Math.min(MAX_PACKET, role === 'host' ? size : theirs.chunk || FALLBACK_PACKET));
  return { mine, theirs: theirs.nonce, packetSize, early };
}

function bleRoom(channel: Channel): { room: RoomLike; closed(): void } {
  let progress: () => void = () => undefined;
  const leaving: (() => void)[] = [];
  channel.onProgress = () => progress();
  return {
    closed: () => leaving.splice(0).forEach((h) => h()),
    room: {
      makeAction: () => ({
        send: (data) => channel.send(data),
        onMessage: (h) => void channel.listen(h),
        onReceiveProgress: (h) => void (progress = h),
      }),
      onPeerJoin: (h) => void h(),
      onPeerLeave: (h) => void leaving.push(h),
      leave: async () => undefined,
    },
  };
}

export interface BleLinkOptions {
  adapter: BleAdapter;
  role: BleRole;
  code: string;
  signal?: AbortSignal;
  log?: LinkLog;
  timeoutMs?: number;
  reuse?: boolean;
  visibility?: Visibility;
  stallMs?: number;
  /** Fail early when the other device says nothing at all after connecting (see link.ts). */
  firstMs?: number;
  /** How long each Bluetooth setup step (hello, code check) may take. */
  stepMs?: number;
}

/**
 * Connects over Bluetooth and returns the same Link the internet route does. The host keeps waiting (and ignores
 * strangers that connect with the wrong code) until `timeoutMs`; the joiner either connects or fails.
 */
export async function openBleLink({ adapter, role, code, signal, log, timeoutMs = WAIT_MS, reuse = false, visibility, stallMs, firstMs, stepMs = STEP_MS }: BleLinkOptions): Promise<Link> {
  const plain = normalizeCode(code);
  if (!plain) throw new Error('That is not a pairing code');
  if (!adapter.roles[role]) throw new Error(role === 'host' ? 'This device cannot wait for a Bluetooth connection. Show the code on the other device and type it here.' : 'This device cannot look for other devices over Bluetooth. Show the code here and type it on the other device.');

  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) throw new Error('Cancelled');
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), Math.max(1, deadline - Date.now()));
    const both = AbortSignal.any(signal ? [signal, timeout.signal] : [timeout.signal]);
    let port: BlePort | null = null;
    let proving = false;
    try {
      log?.(role === 'host' ? 'Waiting for a Bluetooth connection' : 'Looking for the other device over Bluetooth');
      port = await adapter.connect(role, { signal: both, log, reuse, tag: await codeTag(plain) });
      log?.('Bluetooth connected, checking the code');
      const { mine, theirs, packetSize, early } = await within(stepMs, STEP_STUCK, greet(port, role, both));
      const [host, join] = role === 'host' ? [mine, theirs] : [theirs, mine];
      const key = await deriveKey(plain, host, join);
      // Host to join is direction 1, join to host is 2.
      const channel = new Channel(port, key, packetSize, role === 'host' ? 1 : 2, role === 'host' ? 2 : 1);
      const hosting = bleRoom(channel);
      port.onClose(() => {
        channel.fail(new Error(LOST));
        hosting.closed();
      });
      port.onPacket((packet) => channel.hear(packet));
      for (const packet of early.splice(0)) channel.hear(packet);

      // Each side proves it holds the code by sending something only that key can open.
      const proof = new Promise<void>((resolve, reject) => {
        channel.listen((data) => {
          // Whatever comes after the proof is held until the sync's own transport is listening.
          channel.listen(null);
          if (new TextDecoder().decode(data) === AUTH_TEXT) resolve();
          else reject(new Error(BAD_CODE));
        });
        channel.onFail = reject;
      });
      proof.catch(() => undefined);
      proving = true;
      await channel.send(utf8(AUTH_TEXT));
      await within(stepMs, STEP_STUCK, Promise.race([proof, new Promise<never>((_, reject) => both.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true }))]));

      proving = false;
      const transport = roomTransport(hosting.room, { log, visibility, stallMs, firstMs });
      channel.onFail = (error) => {
        log?.(error.message, 'error');
        transport.fail(error);
        hosting.closed();
      };
      hosting.room.onPeerLeave(() => transport.fail(new Error(LOST)));
      log?.('Other device found over Bluetooth, connected');
      const open = port;
      return {
        transport,
        async close(lingerMs = 0) {
          // Closing drops the link, so a device that finished first gives the other a moment to take the last packets.
          if (lingerMs > 0) await new Promise((r) => setTimeout(r, Math.min(lingerMs, 1500)));
          transport.stop();
          await open.close().catch(() => undefined);
        },
      };
    } catch (error) {
      await port?.close().catch(() => undefined);
      // A host that finds the code wrong simply hangs up, so to the joiner a drop during the check means the same.
      const wrongCode = (error as Error).message === BAD_CODE || (proving && [LOST, 'The Bluetooth connection closed'].includes((error as Error).message));
      if (wrongCode && (error as Error).message !== BAD_CODE) error = new Error(BAD_CODE);
      // A stranger (or a neighbour's phone) tried first: keep waiting for the real one.
      if (role === 'host' && wrongCode && !both.aborted && Date.now() < deadline) {
        log?.('Someone connected with a different code. Still waiting for the right device.', 'warn');
        continue;
      }
      // A device that connected but never spoke (or a half-working link): hang up and keep waiting for a good one.
      if (role === 'host' && (error as Error).message === STEP_STUCK && !both.aborted && Date.now() < deadline) {
        log?.('A device connected but did not answer. Still waiting.', 'warn');
        continue;
      }
      if (timeout.signal.aborted && !signal?.aborted) throw new Error('No other device connected over Bluetooth in time. Keep both close together with Bluetooth on, then try again.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

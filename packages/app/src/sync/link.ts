import type { Message, Transport } from '@stickerkit/core';
import { normalizeCode, roomName } from './code';

// A live connection to one other device, made with Trystero (WebRTC, with public relays only to introduce the two
// devices). Everything goes through one channel as framed bytes, so messages arrive in the order they were sent
// and a file can never overtake the message that comes after it.

export const APP_ID = 'sticker-kit.heyitsdean.github.io';
export const WAIT_MS = 2 * 60 * 1000;
/** If nothing at all arrives for this long once connected, the sync is stuck and says so. */
export const STALL_MS = 45 * 1000;
/** After finishing, how long to let the last bytes reach the other device before leaving the room. */
export const LINGER_MS = 2500;

export type LinkLog = (text: string, level?: 'info' | 'warn' | 'error') => void;

export interface Link {
  transport: Transport;
  /** Leaves the room. Pass a short wait after a finished sync so the last data is not cut off. */
  close(lingerMs?: number): Promise<void>;
}

/** The small part of a Trystero room this file uses, so tests can stand in for it. */
export interface RoomLike {
  makeAction(name: string): {
    send(data: Uint8Array): Promise<unknown>;
    onMessage(handler: (data: Uint8Array) => void): unknown;
    /** Fires while a big message is still arriving, so a slow transfer is not mistaken for a stuck one. */
    onReceiveProgress?(handler: () => void): unknown;
  };
  /** Trystero reports relay and connection problems here; without it they are silent. */
  onError?(handler: (error: { code: string; message?: string; turnConfigured?: boolean }) => void): unknown;
  ready?: Promise<void>;
  onPeerJoin(handler: (peer?: unknown) => void, options?: { replay?: boolean }): unknown;
  onPeerLeave(handler: () => void): unknown;
  leave(): Promise<void>;
}

export type JoinRoom = (code: string, name: string) => Promise<RoomLike>;

/** header length (4 bytes) + header JSON + file bytes (for a file message only). */
export function encodeMessage(message: Message): Uint8Array {
  const { bytes, ...header } = 'bytes' in message ? message : { ...message, bytes: undefined };
  const head = new TextEncoder().encode(JSON.stringify(header));
  const body = bytes ?? new Uint8Array(0);
  const frame = new Uint8Array(4 + head.length + body.length);
  new DataView(frame.buffer).setUint32(0, head.length);
  frame.set(head, 4);
  frame.set(body, 4 + head.length);
  return frame;
}

export function decodeMessage(frame: Uint8Array): Message {
  if (frame.length < 4) throw new Error('Message too short');
  const length = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0);
  if (4 + length > frame.length) throw new Error('Message cut short');
  const header = JSON.parse(new TextDecoder().decode(frame.subarray(4, 4 + length))) as Message;
  if (!header || typeof header.type !== 'string') throw new Error('Unreadable message');
  if (header.type === 'file' || header.type === 'bundle') return { ...header, bytes: new Uint8Array(frame.subarray(4 + length)) };
  return header;
}

/** Whether the page is in the background. A hidden page is throttled by the browser, so silence then is not a stall. */
export interface Visibility {
  hidden(): boolean;
  /** Calls back when the page comes to the front again. Returns a way to stop. */
  onVisible(callback: () => void): () => void;
}

export const pageVisibility: Visibility = {
  hidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  onVisible(callback) {
    if (typeof document === 'undefined') return () => undefined;
    const listener = () => document.visibilityState === 'visible' && callback();
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

/** Turns an open room with one other device into a Transport. */
export function roomTransport(
  room: RoomLike,
  { stallMs = STALL_MS, log, visibility = pageVisibility }: { stallMs?: number; log?: LinkLog; visibility?: Visibility } = {},
): Transport & { fail(error: Error): void; stop(): void } {
  const action = room.makeAction('sync');
  let lastSeen = Date.now();
  const seen = () => (lastSeen = Date.now());
  action.onReceiveProgress?.(seen);
  // Time spent in the background does not count, and coming back gives the connection a fresh start.
  const stopWatching = visibility.onVisible(seen);
  const queue: Message[] = [];
  const waiting: { resolve(message: Message): void; reject(error: Error): void }[] = [];
  let failure: Error | null = null;

  action.onMessage((data) => {
    seen();
    let message: Message;
    try {
      message = decodeMessage(data);
    } catch (error) {
      return fail(error as Error);
    }
    const next = waiting.shift();
    if (next) next.resolve(message);
    else queue.push(message);
  });

  function fail(error: Error) {
    failure ??= error;
    for (const next of waiting.splice(0)) next.reject(failure);
  }

  return {
    fail,
    stop: stopWatching,
    async send(message) {
      if (failure) throw failure;
      log?.(`Sent ${message.type}${'bytes' in message ? ` (${Math.ceil(message.bytes.length / 1024)} KB)` : ''}`);
      await action.send(encodeMessage(message));
    },
    receive() {
      const message = queue.shift();
      if (message) return Promise.resolve(message);
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const entry = {
          resolve: (m: Message) => {
            clearInterval(watch);
            log?.(`Received ${m.type}${'bytes' in m ? ` (${Math.ceil(m.bytes.length / 1024)} KB)` : ''}`);
            resolve(m);
          },
          reject: (e: Error) => {
            clearInterval(watch);
            reject(e);
          },
        };
        // A silent other device must not leave the screen on "Syncing…" forever.
        seen();
        const watch = setInterval(() => {
          if (visibility.hidden()) return void seen();
          if (Date.now() - lastSeen > stallMs) fail(new Error(`Nothing has arrived from the other device for ${Math.round(stallMs / 1000)} seconds. Check that Sticker Kit is still open on both, then try again.`));
        }, Math.min(1000, stallMs));
        waiting.push(entry);
      });
    },
  };
}

/** Trystero's own error codes, turned into something a person can act on. */
export function describeRoomError(error: { code: string; message?: string; turnConfigured?: boolean }): string {
  switch (error.code) {
    case 'relay-failed':
      return 'Could not reach one of the introduction servers. Others are tried automatically.';
    case 'peer-connect-failed':
      return 'Found the other device but could not open a direct connection. Your networks may be blocking it (common on mobile data or guest Wi-Fi). Put both devices on the same Wi-Fi and try again.';
    case 'handshake-failed':
    case 'decrypt-failed':
      return 'The other device did not accept the code. Check that both show the same code.';
    case 'room-full':
      return 'Someone else is already using this code.';
    default:
      return `Connection problem (${error.code})${error.message ? `: ${error.message}` : ''}`;
  }
}

const joinWithTrystero: JoinRoom = async (code, name) => {
  // Loaded only when someone starts pairing, so it costs nothing for everyone else.
  const { joinRoom } = await import('trystero');
  const room = joinRoom({ appId: APP_ID, password: code, maxUsers: 2 }, name);
  return room as unknown as RoomLike;
};

/**
 * Opens a room for this code and waits for the other device. Both devices call it with the same code.
 * Rejects if nobody joins in time, or if `signal` is aborted.
 */
export async function openLink(
  code: string,
  { join = joinWithTrystero, timeoutMs = WAIT_MS, signal, log }: { join?: JoinRoom; timeoutMs?: number; signal?: AbortSignal; log?: LinkLog } = {},
): Promise<Link> {
  const plain = normalizeCode(code);
  if (!plain) throw new Error('That is not a pairing code');
  log?.('Loading the connection library');
  const room = await join(plain, await roomName(plain));
  log?.('Asking the public introduction servers for the other device');
  const transport = roomTransport(room, { log });
  let closed = false;
  room.onError?.((error) => {
    if (!closed) log?.(describeRoomError(error), error.code === 'relay-failed' ? 'warn' : 'error');
  });
  void room.ready?.then(() => log?.('Introduction servers reached'), () => undefined);
  const close = async () => {
    closed = true;
    transport.stop();
    await room.leave().catch(() => undefined);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No other device joined with this code in time. Check that both devices show the same code and are online, then try again.')), timeoutMs);
      const stop = () => reject(new Error('Cancelled'));
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
      // `replay` so a device that connected an instant before this line is not missed.
      room.onPeerJoin(
        () => {
          clearTimeout(timer);
          resolve();
        },
        { replay: true },
      );
    });
  } catch (error) {
    await close();
    throw error;
  }
  // From here, losing the other device ends whatever sync is running.
  log?.('Other device found, connected');
  let left: () => void = () => undefined;
  const gone = new Promise<void>((resolve) => (left = resolve));
  room.onPeerLeave(() => {
    left();
    log?.('Other device disconnected', 'warn');
    transport.fail(new Error('The other device disconnected before the sync finished. Try again.'));
  });
  return {
    transport,
    // Leaving the room cuts the connection, so a device that finishes first waits briefly for the other to finish
    // receiving what it just sent, instead of cutting the last file off.
    async close(lingerMs = 0) {
      if (lingerMs > 0) await Promise.race([gone, new Promise((r) => setTimeout(r, lingerMs))]);
      await close();
    },
  };
}

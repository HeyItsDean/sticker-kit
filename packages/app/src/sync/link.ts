import type { Message, Transport } from '@stickerkit/core';
import { normalizeCode, roomName } from './code';

// A live connection to one other device, made with Trystero (WebRTC, with public relays only to introduce the two
// devices). Everything goes through one channel as framed bytes, so messages arrive in the order they were sent
// and a file can never overtake the message that comes after it.

export const APP_ID = 'sticker-kit.heyitsdean.github.io';
export const WAIT_MS = 2 * 60 * 1000;

export interface Link {
  transport: Transport;
  close(): Promise<void>;
}

/** The small part of a Trystero room this file uses, so tests can stand in for it. */
export interface RoomLike {
  makeAction(name: string): {
    send(data: Uint8Array): Promise<unknown>;
    onMessage(handler: (data: Uint8Array) => void): unknown;
  };
  onPeerJoin(handler: () => void, options?: { replay?: boolean }): unknown;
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

/** Turns an open room with one other device into a Transport. */
export function roomTransport(room: RoomLike): Transport & { fail(error: Error): void } {
  const action = room.makeAction('sync');
  const queue: Message[] = [];
  const waiting: { resolve(message: Message): void; reject(error: Error): void }[] = [];
  let failure: Error | null = null;

  action.onMessage((data) => {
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
    async send(message) {
      if (failure) throw failure;
      await action.send(encodeMessage(message));
    },
    receive() {
      const message = queue.shift();
      if (message) return Promise.resolve(message);
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
    },
  };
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
  { join = joinWithTrystero, timeoutMs = WAIT_MS, signal }: { join?: JoinRoom; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Link> {
  const plain = normalizeCode(code);
  if (!plain) throw new Error('That is not a pairing code');
  const room = await join(plain, await roomName(plain));
  const transport = roomTransport(room);
  const close = () => room.leave().catch(() => undefined);

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No other device joined with this code. Check the code and try again.')), timeoutMs);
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
  room.onPeerLeave(() => transport.fail(new Error('The other device disconnected')));
  return { transport, close };
}

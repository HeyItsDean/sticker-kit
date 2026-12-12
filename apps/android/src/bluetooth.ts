import type { BleAdapter, BlePort } from '@stickerkit/app/ble';
import { StickerBle } from './native';

// Bluetooth for the Android app. Unlike a web page, the phone can also wait to be found, so it can be either side:
// the one that shows the code (host) or the one that types it (join).

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const androidBluetooth: BleAdapter = {
  roles: { host: true, join: true },
  async connect(role, { signal, log, tag }) {
    const { supported, enabled } = await StickerBle.capabilities();
    if (!supported) throw new Error('This phone has no Bluetooth Low Energy');
    if (!enabled) log?.('Bluetooth looks switched off. Turn it on if the connection fails.', 'warn');

    let handler: ((packet: Uint8Array) => void) | null = null;
    const held: Uint8Array[] = [];
    const closers: (() => void)[] = [];
    let closed = false;
    const hangUp = () => {
      if (closed) return;
      closed = true;
      closers.splice(0).forEach((h) => h());
    };
    const listeners = [
      await StickerBle.addListener('packet', ({ value }) => {
        const packet = fromBase64(value);
        if (handler) handler(packet);
        else held.push(packet);
      }),
      await StickerBle.addListener('closed', hangUp),
      await StickerBle.addListener('stage', ({ text }) => log?.(`Bluetooth: ${text}`)),
    ];
    const cleanUp = () => listeners.forEach((l) => void l.remove());
    const stop = () => void StickerBle.close().catch(() => undefined);
    signal?.addEventListener('abort', stop, { once: true });

    let maxPacket: number;
    try {
      ({ maxPacket } = await (role === 'host' ? StickerBle.host({ tag }) : StickerBle.join({ tag })));
    } catch (error) {
      cleanUp();
      throw signal?.aborted ? new Error('Cancelled') : error;
    }
    signal?.removeEventListener('abort', stop);

    const port: BlePort = {
      maxPacket,
      async write(packet) {
        if (closed) throw new Error('The Bluetooth connection closed');
        await StickerBle.write({ value: toBase64(packet) });
      },
      onPacket(h) {
        handler = h;
        for (const packet of held.splice(0)) h(packet);
      },
      onClose: (h) => void closers.push(h),
      async close() {
        cleanUp();
        await StickerBle.close().catch(() => undefined);
        hangUp();
      },
    };
    return port;
  },
};

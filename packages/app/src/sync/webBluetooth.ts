import { BLE_RX, BLE_SERVICE, BLE_TX, type BleAdapter, type BlePort } from './ble';

// Bluetooth from a web page (Chrome and Edge on desktop and Android, the extension, and Edge's WebView in the Windows
// app). A web page can only be the "central": it can look for a device and connect to it, never wait to be found.
// So this device must be the one where the code is typed; the other device (the phone app) shows it and waits.
// Safari, Firefox and the macOS/Linux desktop webviews have no Web Bluetooth, so nothing is offered there.

interface GattCharacteristic extends EventTarget {
  value?: DataView;
  startNotifications(): Promise<GattCharacteristic>;
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValue(value: BufferSource): Promise<void>;
}
interface GattServer {
  connected: boolean;
  connect(): Promise<GattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<GattCharacteristic> }>;
}
interface BluetoothDeviceLike extends EventTarget {
  name?: string;
  gatt?: GattServer;
}
interface BluetoothLike {
  requestDevice(options: { filters: { services: string[] }[] }): Promise<BluetoothDeviceLike>;
}

const bluetooth = (): BluetoothLike | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { bluetooth?: BluetoothLike }).bluetooth);

export const webBluetoothAvailable = () => !!bluetooth() && (typeof isSecureContext === 'undefined' || isSecureContext);

let lastDevice: BluetoothDeviceLike | null = null;

async function open(device: BluetoothDeviceLike): Promise<BlePort> {
  const gatt = device.gatt;
  if (!gatt) throw new Error('This device does not allow Bluetooth connections');
  const server = await gatt.connect();
  const service = await server.getPrimaryService(BLE_SERVICE);
  const rx = await service.getCharacteristic(BLE_RX);
  const tx = await service.getCharacteristic(BLE_TX);

  let handler: ((packet: Uint8Array) => void) | null = null;
  const held: Uint8Array[] = [];
  const closers: (() => void)[] = [];
  let closed = false;
  const hangUp = () => {
    if (closed) return;
    closed = true;
    closers.splice(0).forEach((h) => h());
  };

  tx.addEventListener('characteristicvaluechanged', (event) => {
    const view = ((event.target as unknown as GattCharacteristic).value as DataView) ?? null;
    if (!view) return;
    const packet = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
    if (handler) handler(packet);
    else held.push(packet);
  });
  device.addEventListener('gattserverdisconnected', hangUp);
  // Listening comes first: the other side answers as soon as it hears from us.
  await tx.startNotifications();

  return {
    // A page is not told the link's size. The device that waits tells us in its first packet.
    maxPacket: null,
    async write(packet) {
      if (closed) throw new Error('The Bluetooth connection closed');
      // Without a response is much faster; the app-level acknowledgements already keep the sender from flooding.
      if (rx.writeValueWithoutResponse) await rx.writeValueWithoutResponse(packet as Uint8Array<ArrayBuffer>);
      else await rx.writeValue(packet as Uint8Array<ArrayBuffer>);
    },
    onPacket(h) {
      handler = h;
      for (const packet of held.splice(0)) h(packet);
    },
    onClose: (h) => void closers.push(h),
    async close() {
      if (server.connected) server.disconnect();
      hangUp();
    },
  };
}

/** Looks for the device showing the code. The browser asks the person to pick it from its own list. */
export const webBluetooth: BleAdapter = {
  roles: { host: false, join: true },
  needsTap: true,
  async connect(role, { reuse, log }) {
    const api = bluetooth();
    if (role !== 'join' || !api) throw new Error('This browser cannot connect over Bluetooth');
    // A device picked once can be reconnected without asking again, which is how a dropped sync carries on.
    if (reuse && lastDevice) {
      try {
        log?.('Reconnecting to the same device');
        return await open(lastDevice);
      } catch {
        log?.('Could not reconnect directly, choose the device again', 'warn');
      }
    }
    log?.('Choose the other device in the Bluetooth list that appears');
    try {
      lastDevice = await api.requestDevice({ filters: [{ services: [BLE_SERVICE] }] });
    } catch (error) {
      const name = (error as Error).name;
      if (name === 'NotFoundError') throw new Error('No device was chosen. On the other device, open Sync, choose Bluetooth and show the code, then try again.');
      if (name === 'SecurityError' || name === 'NotAllowedError') throw new Error('This browser did not allow Bluetooth. Check that Bluetooth is on and allowed for this site.');
      throw error;
    }
    return open(lastDevice);
  },
};

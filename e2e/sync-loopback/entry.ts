import { Library, runSync } from '@stickerkit/core';
import { openLink, type JoinRoom } from '@app/sync/link';
import { joinRoom } from 'trystero';
import { normalizeCode, roomName } from '@app/sync/code';
(window as any).H = {
  async make(name: string, count: number, kb: number) {
    const lib = new Library({ name });
    await lib.db.delete(); await lib.db.open();
    const files = [];
    for (let i = 0; i < count; i++) {
      const w = 512, h = 512; const c = new OffscreenCanvas(w, h); const g = c.getContext('2d')!;
      const img = g.createImageData(w, h); {const sub = img.data.subarray(0, Math.min(img.data.length, kb * 1024)); for (let o=0;o<sub.length;o+=65536) crypto.getRandomValues(sub.subarray(o, Math.min(sub.length,o+65536)));}
      for (let p = 3; p < img.data.length; p += 4) img.data[p] = 255;
      g.putImageData(img, 0, 0);
      const blob = await c.convertToBlob({ type: 'image/png' });
      files.push({ name: `s${i}-${name}.png`, bytes: new Uint8Array(await blob.arrayBuffer()) });
    }
    await lib.add(files as any);
    (window as any).lib = lib;
    return files.reduce((n, f) => n + f.bytes.length, 0);
  },
  async run(code: string, relay: string) {
    const logs: string[] = [];
    const log = (t: string, l?: string) => logs.push(`${Math.round(performance.now())} ${l ?? 'info'} ${t}`);
    const join: JoinRoom = async (c, name) => joinRoom({ appId: 'harness', password: c, maxUsers: 2, relayConfig: { urls: [relay] } } as any, name) as any;
    const t0 = performance.now();
    try {
      const link = await openLink(code, { join, log, timeoutMs: 30000 });
      const lib = (window as any).lib as Library;
      const report = await runSync(lib, link.transport, Date.now, (p) => { if (p.bytesTotal && p.done !== undefined && p.done % 5 === 0) log(`progress ${p.bytesDone}/${p.bytesTotal}`); });
      await link.close(1500);
      return { ok: true, report, ms: performance.now() - t0, logs, count: await lib.db.stickers.count(), blobs: await lib.db.blobs.count() };
    } catch (e: any) { return { ok: false, error: e.message, ms: performance.now() - t0, logs }; }
  },
};
(window as any).H.order = async (code: string, relay: string, who: number) => {
  const join: JoinRoom = async (c, name) => joinRoom({ appId: 'harness', password: c, maxUsers: 2, relayConfig: { urls: [relay] } } as any, name) as any;
  const link = await openLink(code, { join, timeoutMs: 30000 });
  const got: string[] = [];
  const rx = (async () => { for (let i = 0; i < 3; i++) { const m = await link.transport.receive(); got.push(m.type + ('bytes' in m ? `:${m.bytes.length}` : '')); } })();
  await link.transport.send({ type: 'bundle', bytes: new Uint8Array(4_000_000).fill(7) });
  await link.transport.send({ type: 'done' });
  await link.transport.send({ type: 'want', hashes: [] });
  await rx; await new Promise(r => setTimeout(r, 1000));
  return got;
};

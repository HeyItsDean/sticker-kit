// Not part of the normal test run. `BENCH=1 pnpm vitest run packages/app/test/bench.test.ts` prints the table in docs/STICKER-GUIDE.md.
import { describe, it } from 'vitest';
import { analyseContent, analyseFrames } from '../src/compress/analyze';
import { encodeAs } from '../src/compress/encode';
import { NEUTRAL_OUTPUT, type Output } from '../src/compress/options';
import { encodeAvif, encodeBest, encodeStill, withQuality, NEUTRAL_STILL } from '../src/compress/still';
import { estimateMoving, measureMoving } from '../src/compress/verify';
import { renderAnimation } from '../src/compress/pipeline';
import { encodeGif, NEUTRAL_GIF } from '../src/gifedit';
import { corpus } from './helpers/corpus';
import { useNodeAvifAndPng, useNodeWebp } from './helpers/webpNode';

const kb = (n: number) => (n / 1024).toFixed(1);
const q = (x: { ssim: number; psnr: number } | null | undefined) => (!x ? 'n/a' : x.psnr === Infinity ? '1.000' : x.ssim.toFixed(3));

describe.skipIf(!process.env.BENCH)('benchmark', () => {
  it('stills', async () => {
    useNodeWebp();
    useNodeAvifAndPng();
    const rows: string[] = [];
    for (const s of corpus().filter((c) => c.frames.length === 1)) {
      const p = { rgba: s.frames[0].rgba, width: s.width, height: s.height };
      const content = analyseContent(p.rgba, p.width, p.height);
      const t0 = Date.now();
      const plain = await encodeStill(p, { ...NEUTRAL_STILL, colors: 0 }, 'png', 'search');
      const opt = await encodeStill(p, { ...NEUTRAL_STILL, colors: 0 }, 'png', 'final');
      const lossy = await withQuality(p, await encodeStill(p, { ...NEUTRAL_STILL, quality: 80 }, 'webp', 'final'));
      const near = await withQuality(p, await encodeStill(p, { ...NEUTRAL_STILL, lossless: true, nearLossless: 60 }, 'webp', 'final'));
      const t1 = Date.now();
      let est = 0;
      const best = await withQuality(p, await encodeBest(p, { ...NEUTRAL_STILL, quality: 80 }, (b) => (est = b)));
      const t2 = Date.now();
      const avif = await encodeAvif(p, 80, content.kind);
      rows.push(`| ${s.label} | ${content.kind} (${content.colors >= 4096 ? '4096+' : content.colors} col) | ${kb(plain.bytes.length)} | ${kb(opt.bytes.length)} | ${kb(lossy.bytes.length)} (${q(lossy.quality)}) | ${kb(near.bytes.length)} (${q(near.quality)}) | **${kb(best.bytes.length)}** (${q(best.quality)}) ${best.detail.split(',')[0]} | ${kb(est)} | ${kb(avif.bytes.length)} | ${t2 - t1} ms |`);
      void t0;
    }
    console.log('\nSTILLS\n| Picture | Looks like | PNG plain | PNG optimised | WebP 80 (SSIM) | WebP near-lossless 60 (SSIM) | Best fit (SSIM) | first estimate | AVIF 80 | Best fit time |\n|---|---|---|---|---|---|---|---|---|---|\n' + rows.join('\n'));
  }, 600000);

  it('animations', async () => {
    useNodeWebp();
    useNodeAvifAndPng();
    const rows: string[] = [];
    for (const s of corpus().filter((c) => c.frames.length > 1)) {
      const picture = { frames: s.frames, width: s.width, height: s.height, repeats: 0 };
      const content = analyseFrames(s.frames, s.width, s.height);
      const gif = encodeGif(s.frames, s.width, s.height, 0);
      const run = async (o: Partial<Output>, format: 'webp' | 'gif' | 'apng') => {
        const t = Date.now();
        const r = await encodeAs(format, picture, { ...NEUTRAL_OUTPUT, ...o }, 'final', { sample: [0, 7, 15, 23] });
        return { r, ms: Date.now() - t, q: await measureMoving(picture, r) };
      };
      const lossy = await run({ quality: 75 }, 'webp');
      const lossless = await run({ lossless: true }, 'webp');
      const near = await run({ lossless: true, nearLossless: 60 }, 'webp');
      const apng = await run({ colors: 256 }, 'apng');
      const g = await run({ colors: 256 }, 'gif');
      const est = await estimateMoving(picture, 'webp', { ...NEUTRAL_OUTPUT, quality: 75 }, {});
      const t = Date.now();
      const auto = await renderAnimation(gif, { ...NEUTRAL_GIF, out: { ...NEUTRAL_OUTPUT, format: 'webp' } });
      rows.push(`| ${s.label} | ${content.kind} | ${kb(gif.length)} | ${kb(g.r.bytes.length)} (${q(g.q)}) | ${kb(apng.r.bytes.length)} (${q(apng.q)}) | ${kb(lossy.r.bytes.length)} (${q(lossy.q)}) | ${kb(lossless.r.bytes.length)} | ${kb(near.r.bytes.length)} (${q(near.q)}) | **${kb(auto.bytes.length)}** (${q(auto.quality)}) ${auto.detail.split(',')[0]} | ${kb(est)} vs ${kb(lossy.r.bytes.length)} | ${Date.now() - t} ms |`);
    }
    console.log('\nANIMATIONS\n| Picture | Looks like | Source GIF | GIF 256 (SSIM) | APNG 256 (SSIM) | WebP 75 (SSIM) | WebP lossless | WebP near-lossless 60 (SSIM) | Auto → WebP (SSIM) | estimate vs actual (WebP 75) | Auto time |\n|---|---|---|---|---|---|---|---|---|---|---|\n' + rows.join('\n'));
  }, 900000);
});

// Real WebRTC between two browser contexts, with a tiny local relay standing in for the public introduction servers.
// Proves the whole stack (Trystero link, framing, runSync) moves a library both ways, with no internet.
//
//   node e2e/sync-loopback/run.mjs [stickers=20] [kbEach=200]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [count = '20', kb = '200'] = process.argv.slice(2);

const build = spawn(join(root, 'node_modules/.bin/vite'), ['build', '--config', join(here, 'vite.config.mjs')], { stdio: 'inherit', cwd: root });
await new Promise((resolve, reject) => build.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('build failed')))));

const relay = spawn(process.execPath, [join(here, 'relay.mjs')], { stdio: 'inherit' });
const bundle = readFileSync(join(here, 'dist', 'bundle.js'));
const web = createServer((req, res) => {
  res.setHeader('content-type', req.url.endsWith('.js') ? 'text/javascript' : 'text/html');
  res.end(req.url.endsWith('.js') ? bundle : '<script src="/bundle.js"></script>');
}).listen(7778);

let failed = false;
try {
  await new Promise((r) => setTimeout(r, 500));
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const pages = [];
  for (let i = 0; i < 2; i++) {
    const page = await (await browser.newContext()).newPage();
    await page.goto('http://127.0.0.1:7778/');
    pages.push(page);
  }
  await Promise.all(pages.map((p, i) => p.evaluate(([n, c, k]) => H.make(n, c, k), [i ? 'b' : 'a', +count, +kb])));
  const results = await Promise.all(pages.map((p) => p.evaluate((c) => H.run(c, 'ws://127.0.0.1:7777'), 'ABCDEFGHJK')));
  for (const r of results) {
    console.log(JSON.stringify({ ok: r.ok, error: r.error, report: r.report, ms: Math.round(r.ms), stickers: r.count, blobs: r.blobs }));
    if (!r.ok || r.count !== 2 * +count || r.blobs !== 2 * +count || r.report.filesFailed) failed = true;
  }
  if (failed) for (const r of results) console.log(r.logs.join('\n'));
  await browser.close();
} finally {
  relay.kill();
  web.close();
}
if (failed) process.exit(1);
console.log('Sync loopback passed: both libraries now hold everything.');

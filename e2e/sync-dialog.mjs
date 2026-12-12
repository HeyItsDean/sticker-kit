// Phone-size check of the Sync dialog: the buttons that matter are visible, reachable and not cut off.
//
//   pnpm build:web && node e2e/sync-dialog.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'apps/web/dist');
const shots = join(root, 'e2e/out/shots');
mkdirSync(shots, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const server = createServer((req, res) => {
  let file = join(dist, decodeURIComponent(req.url.split('?')[0]));
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
  res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
  res.end(readFileSync(file));
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.setDefaultTimeout(8000);
try {
  await page.goto(url);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Sync with another device' }).click();
  const dialog = page.getByRole('dialog');
  for (const name of ['Show a code', 'Scan a code', 'Or send as a file (any app)']) {
    const button = dialog.getByRole('button', { name });
    await button.waitFor();
    const box = await button.boundingBox();
    if (!box || box.x < 0 || box.x + box.width > 360) throw new Error(`"${name}" is cut off on a 360 px phone: ${JSON.stringify(box)}`);
  }
  await page.screenshot({ path: join(shots, 'sync-dialog-phone.png') });
  await dialog.getByRole('button', { name: 'Show a code' }).click();
  await dialog.getByText('scan this or type the code').waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
  console.log('Sync dialog phone check passed (e2e/out/shots/sync-dialog-phone.png)');
} finally {
  await browser.close();
  server.close();
}

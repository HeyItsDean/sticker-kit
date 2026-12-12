import { defineConfig } from 'vite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
// Trystero belongs to the app package, so it is looked up from there.
const trystero = createRequire(join(root, 'packages/app/package.json')).resolve('trystero');
export default defineConfig({
  root: here,
  logLevel: 'warn',
  resolve: {
    alias: {
      '@app': join(root, 'packages/app/src'),
      trystero: trystero,
      '@stickerkit/core': join(root, 'packages/core/src/index.ts'),
    },
  },
  build: { lib: { entry: join(here, 'entry.ts'), formats: ['iife'], name: 'Hx', fileName: () => 'bundle.js' }, outDir: join(here, 'dist'), emptyOutDir: true, minify: false },
});

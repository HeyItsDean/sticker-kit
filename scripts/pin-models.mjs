// Fills packages/app/src/autotag/pins.json: for each Smart tags model, the exact Hugging Face commit and every file's
// size and SHA-256, so the app can refuse a file that is not the one that was tested. Run in CI (the workflow
// "Smart tags models"), or by hand with network access:  node scripts/pin-models.mjs
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { MODELS } from '../packages/app/src/autotag/registry.ts';

const out = {};
for (const model of Object.values(MODELS)) {
  const info = await (await fetch(`https://huggingface.co/api/models/${model.repo}/revision/${model.revision}`)).json();
  const revision = info.sha;
  if (!revision) throw new Error(`No commit for ${model.repo}`);
  const files = {};
  for (const file of model.files) {
    const response = await fetch(`https://huggingface.co/${model.repo}/resolve/${revision}/${file.path}`);
    if (!response.ok) throw new Error(`${file.path}: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    files[file.path] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    console.log(model.id, file.path, bytes.length);
  }
  out[model.id] = { revision, files };
}
writeFileSync(new URL('../packages/app/src/autotag/pins.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');

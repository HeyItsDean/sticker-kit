// Runs the real Smart tags pipeline (the same engine.ts the app uses) with the real models on a few photos, in Node with
// onnxruntime-node. Used by the "Smart tags models" workflow; copy it next to node_modules that hold onnxruntime-node,
// sharp and tsx, and set REPO to the repository root.
import { readFileSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// BACKEND=web uses onnxruntime-web (WebAssembly), which is what the app runs; the default is onnxruntime-node.
const loaded = await import(process.env.BACKEND === 'web' ? 'onnxruntime-web' : 'onnxruntime-node');
const ort = loaded.InferenceSession ? loaded : loaded.default;
console.log('backend', process.env.BACKEND ?? 'node');
import sharp from 'sharp';

const repo = process.env.REPO;
const { MODELS, urlOf } = await import(join(repo, 'packages/app/src/autotag/registry.ts'));
const { VisionEngine, EmojiEngine, emojiFor, clipInput } = await import(join(repo, 'packages/app/src/autotag/engine.ts'));

const dir = '/tmp/smoke-models';
mkdirSync(dir, { recursive: true });
async function fetchTo(url, name) {
  const path = join(dir, name.replaceAll('/', '_'));
  if (!existsSync(path)) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    writeFileSync(path, Buffer.from(await r.arrayBuffer()));
  }
  return new Uint8Array(readFileSync(path));
}
const file = (id, path) => fetchTo(urlOf(MODELS[id], MODELS[id].files.find((f) => f.path === path)), `${id}-${path}`);
const text = (b) => JSON.parse(new TextDecoder().decode(b));

const t0 = Date.now();
const vision = await VisionEngine.load(
  ort,
  { vision: await file('vision', 'onnx/vision_model_quantized.onnx'), text: await file('vision', 'onnx/text_model_quantized.onnx'), tokenizer: text(await file('vision', 'tokenizer.json')) },
  null,
  async () => undefined,
);
console.log(`vision loaded and word table built in ${Date.now() - t0} ms`);
const finder = await EmojiEngine.load(ort, {
  model: await file('emoji', 'model.onnx'),
  tokenizer: text(await file('emoji', 'tokenizer.json')),
  metadata: text(await file('emoji', 'metadata.json')),
  vectors: await file('emoji', 'emoji_vectors.npy'),
});
console.log('emoji finder loaded');

for (const word of ['cat', 'fire', 'happy birthday', 'thumbs up', 'pizza']) console.log('finder', word, (await finder.suggest(word)).map((s) => s.emoji).join(' '));

const photos = {
  cats: 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/cats.jpg',
  tiger: 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/tiger.jpg',
  football: 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/football-match.jpg',
};
const results = {};
for (const [name, url] of Object.entries(photos)) {
  const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
  const { data } = await sharp(bytes).resize(224, 224, { fit: 'contain', background: '#fff' }).flatten({ background: '#fff' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const start = Date.now();
  const found = vision.rank(await vision.embed(clipInput(data)));
  const emoji = await emojiFor(found, finder);
  results[name] = { tags: found.map((f) => `${f.word}:${f.score.toFixed(2)}`), emoji, ms: Date.now() - start };
  console.log(name, JSON.stringify(results[name]));
}
const has = (name, ...words) => words.some((w) => results[name].tags.some((t) => t.startsWith(w + ':')));
const problems = [];
if (!has('cats', 'cat', 'kitten')) problems.push('cats photo was not tagged cat or kitten');
if (!has('tiger', 'tiger', 'cat')) problems.push('tiger photo was not tagged tiger or cat');
if (!has('football', 'soccer ball', 'football', 'crowd')) problems.push('football photo was not tagged soccer ball, football or crowd');
if (!Object.values(results).every((r) => r.emoji.length)) problems.push('a photo got no emoji');
if (problems.length) {
  console.error('SMOKE FAILED:', problems.join('; '));
  process.exit(1);
}
console.log('SMOKE OK');

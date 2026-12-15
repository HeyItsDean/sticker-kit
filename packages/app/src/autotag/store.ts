// Keeping the models on the device: download with progress and cancel, check, list, measure, delete.
// Files live in Cache Storage (the same place as the cut-out models), one cache for all of Smart tags.

import { MODELS, MODEL_IDS, totalBytes, urlOf, type ModelFile, type ModelId, type ModelInfo } from './registry';

const CACHE = 'sticker-kit-autotag-models';
const INDEX = 'sticker-kit.autotag-models';

export interface Installed {
  version: number;
  bytes: number;
  at: number;
}

const listeners = new Set<() => void>();
let installed: Partial<Record<ModelId, Installed>> = readIndex();

function readIndex(): Partial<Record<ModelId, Installed>> {
  try {
    const raw = JSON.parse(localStorage.getItem(INDEX) ?? '{}');
    const out: Partial<Record<ModelId, Installed>> = {};
    for (const id of MODEL_IDS) {
      const v = raw?.[id];
      if (v && typeof v.version === 'number' && typeof v.bytes === 'number') out[id] = { version: v.version, bytes: v.bytes, at: Number(v.at) || 0 };
    }
    return out;
  } catch {
    return {};
  }
}

function saveIndex() {
  try {
    localStorage.setItem(INDEX, JSON.stringify(installed));
  } catch {
    // Not kept after closing; the models still work until then.
  }
  listeners.forEach((l) => l());
}

export const subscribeModels = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const getInstalled = () => installed;
export const isInstalled = (id: ModelId) => !!installed[id];
export const needsUpdate = (id: ModelId) => !!installed[id] && installed[id]!.version < MODELS[id].version;

// A cache key given as a bare path is resolved against the page or worker doing the asking, and a worker lives at a
// different path from the page, so the same name pointed at two places. Keys are therefore absolute, on a made-up host.
const key = (model: ModelInfo, file: ModelFile, version = model.version) => `https://autotag.invalid/${model.id}/${version}/${file.path}`;
/** How the first release stored files (from the page, so under the page's own address). */
const legacyKey = (model: ModelInfo, file: ModelFile, version: number) => new URL(`/${model.id}/${version}/${file.path}`, self.location.origin).href;

/** Cache Storage name for the tag-word table, made once from the picture model's text half. */
export const TABLE_CACHE = CACHE;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class DownloadCancelled extends Error {
  constructor() {
    super('Download cancelled');
  }
}

async function fetchFile(model: ModelInfo, file: ModelFile, signal: AbortSignal, onBytes: (n: number) => void): Promise<Uint8Array> {
  const response = await fetch(urlOf(model, file), { signal });
  if (!response.ok) throw new Error(`Could not download ${file.path} (${response.status})`);
  const chunks: Uint8Array[] = [];
  let got = 0;
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onBytes(value.length);
    }
  } else {
    const all = new Uint8Array(await response.arrayBuffer());
    chunks.push(all);
    got = all.length;
    onBytes(got);
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return bytes;
}

/** Sizes listed on the model pages are rounded, so only a clearly short file is refused. */
export const looksComplete = (file: ModelFile, got: number) => got >= file.bytes * 0.8;

/**
 * Downloads every file of a model, checks each, and keeps them. Progress is 0–1 over the whole model. Throws
 * DownloadCancelled if `signal` fires. Nothing half-downloaded is kept as installed.
 */
export async function downloadModel(id: ModelId, progress: (share: number) => void, signal: AbortSignal): Promise<void> {
  const model = MODELS[id];
  const total = totalBytes(model);
  let done = 0;
  const cache = await caches.open(CACHE);
  try {
    for (const file of model.files) {
      const bytes = await fetchFile(model, file, signal, (n) => {
        done += n;
        progress(Math.min(1, done / total));
      });
      if (!looksComplete(file, bytes.length)) throw new Error(`${file.path} was cut short`);
      if (file.sha256 && (await sha256Hex(bytes)) !== file.sha256) throw new Error(`${file.path} did not match its checksum, so it was not kept`);
      await cache.put(key(model, file), new Response(bytes as unknown as BodyInit, { headers: { 'content-type': 'application/octet-stream' } }));
    }
  } catch (error) {
    // Drop what this attempt stored, but never the working older copy that an update started from.
    await removeFiles(id, installed[id]?.version).catch(() => undefined);
    if (signal.aborted) throw new DownloadCancelled();
    throw error;
  }
  await removeFiles(id, model.version).catch(() => undefined);
  installed = { ...installed, [id]: { version: model.version, bytes: totalBytes(model), at: Date.now() } };
  saveIndex();
  progress(1);
}

/** Deletes the model's cached files, except those of `keepVersion` when given. */
async function removeFiles(id: ModelId, keepVersion?: number) {
  const cache = await caches.open(CACHE);
  for (const request of await cache.keys()) {
    const [first, version] = new URL(request.url).pathname.split('/').filter(Boolean);
    if (first === id && String(keepVersion) !== version) await cache.delete(request);
  }
}

/** Frees the space. Anything tagged already keeps its tags. */
export async function deleteModel(id: ModelId): Promise<void> {
  await removeFiles(id);
  const { [id]: _gone, ...rest } = installed;
  installed = rest;
  saveIndex();
}

/** The bytes of a file at a known version. Used by the worker, which cannot see the installed list. */
export async function readCached(id: ModelId, version: number, path: string): Promise<Uint8Array> {
  const model = MODELS[id];
  const file = model.files.find((f) => f.path === path);
  const cache = await caches.open(CACHE);
  const entry = file && ((await cache.match(key(model, file, version))) ?? (await cache.match(legacyKey(model, file, version))));
  if (!entry) throw new Error(`${model.label} is not downloaded`);
  return new Uint8Array(await entry.arrayBuffer());
}

/** A downloaded file's bytes, or an error telling the person to download again. */
export async function readModelFile(id: ModelId, path: string): Promise<Uint8Array> {
  const model = MODELS[id];
  const file = model.files.find((f) => f.path === path);
  if (!file) throw new Error(`Unknown model file ${path}`);
  const cache = await caches.open(CACHE);
  const at = installed[id]?.version ?? model.version;
  const entry = (await cache.match(key(model, file, at))) ?? (await cache.match(legacyKey(model, file, at)));
  if (!entry) {
    if (installed[id]) {
      const { [id]: _lost, ...rest } = installed;
      installed = rest;
      saveIndex();
    }
    throw new Error(`${model.label} is not downloaded`);
  }
  return new Uint8Array(await entry.arrayBuffer());
}

/** What the browser says this site may store and has stored, when it says. */
export async function storageUse(): Promise<{ used: number; quota: number } | null> {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return usage !== undefined && quota !== undefined ? { used: usage, quota } : null;
  } catch {
    return null;
  }
}

/** True on a connection the browser says is metered or slow, so the offer can say to prefer Wi-Fi. */
export function onMeteredConnection(): boolean {
  const c = (navigator as unknown as { connection?: { saveData?: boolean; type?: string; effectiveType?: string } }).connection;
  return !!c && (c.saveData === true || c.type === 'cellular' || c.effectiveType === '2g' || c.effectiveType === '3g');
}

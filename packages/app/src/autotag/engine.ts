// The tagging brain, with no browser parts, so it runs the same in a worker, in the page and in tests.
//
//  1. Vision (CLIP): the picture becomes a point in "meaning space". Every word in vocab.ts has a point of its own
//     (made once from its sentence and kept). The nearest words are the tags.
//  2. Emoji (EmojiFinder v2, optional): each tag, as words, becomes emoji. Without that model the emoji written
//     next to the words in vocab.ts are used, so emoji still work, just with fewer ideas.

import { CONCEPTS, isTag, PROMPTS } from './vocab';
import { makeClipTokenizer } from './clipBpe';
import { makeWordPiece, type WordPiece } from './wordpiece';
import { matVec, normalize, readNpy, softmax, topIndexes } from './math';

/** The slice of onnxruntime-web used here, so a test or a different build can stand in for it. */
export interface OrtLike {
  Tensor: new (type: string, data: ArrayLike<number> | BigInt64Array, dims: number[]) => unknown;
  InferenceSession: { create(bytes: Uint8Array, options?: Record<string, unknown>): Promise<SessionLike> };
}
export interface SessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number>; dims?: readonly number[] }>>;
}

export const CLIP_SIDE = 224;
export const CLIP_MEAN = [0.48145466, 0.4578275, 0.40821073] as const;
export const CLIP_STD = [0.26862954, 0.26130258, 0.27577711] as const;

/** 224×224 RGBA pixels to the planar, normalised floats CLIP expects. */
export function clipInput(rgba: ArrayLike<number>): Float32Array {
  const plane = CLIP_SIDE * CLIP_SIDE;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) out[c * plane + i] = (rgba[i * 4 + c] / 255 - CLIP_MEAN[c]) / CLIP_STD[c];
  return out;
}

const ints = (values: number[]) => BigInt64Array.from(values, (v) => BigInt(v));

function pick(outputs: Record<string, { data: ArrayLike<number> }>, names: readonly string[], prefer: string[]) {
  for (const p of prefer) {
    const found = names.find((n) => n.toLowerCase().includes(p));
    if (found) return outputs[found];
  }
  return outputs[names[0]];
}

export interface Tagged {
  word: string;
  score: number;
}

export interface VisionFiles {
  vision: Uint8Array;
  text: Uint8Array;
  tokenizer: unknown;
}

export class VisionEngine {
  private constructor(
    private readonly ort: OrtLike,
    private readonly image: SessionLike,
    /** One normalised row per concept. */
    private readonly words: Float32Array,
    private readonly dim: number,
  ) {}

  /**
   * `kept` is the word table from last time, if there is one that still matches the vocabulary. Otherwise it is made
   * here, which takes a few seconds, and handed to `keep` so it is only done once.
   */
  static async load(ort: OrtLike, files: VisionFiles, kept: Float32Array | null, keep: (table: Float32Array) => Promise<void>, options: Record<string, unknown> = {}): Promise<VisionEngine> {
    const image = await ort.InferenceSession.create(files.vision, options);
    let words = kept;
    let dim = kept ? kept.length / CONCEPTS.length : 0;
    if (!words || !Number.isInteger(dim) || dim === 0) {
      const text = await ort.InferenceSession.create(files.text, options);
      const tokenizer = makeClipTokenizer(files.tokenizer);
      const rows: Float32Array[] = [];
      const batch = 16;
      for (let i = 0; i < PROMPTS.length; i += batch) {
        const part = PROMPTS.slice(i, i + batch).map((p) => tokenizer.encode(p).ids);
        const flat = ints(part.flat());
        const feeds: Record<string, unknown> = { input_ids: new ort.Tensor('int64', flat, [part.length, 77]) };
        if (text.inputNames.includes('attention_mask')) feeds.attention_mask = new ort.Tensor('int64', ints(part.flatMap((ids) => ids.map((id, k) => (k === 0 || id !== 0 ? 1 : 0)))), [part.length, 77]);
        const out = pick(await text.run(feeds), text.outputNames, ['text_embeds', 'embed']);
        const d = out.data.length / part.length;
        dim = d;
        for (let r = 0; r < part.length; r++) rows.push(normalize(Float32Array.from({ length: d }, (_, k) => out.data[r * d + k])));
      }
      words = new Float32Array(rows.length * dim);
      rows.forEach((row, r) => words!.set(row, r * dim));
      await keep(words).catch(() => undefined);
    }
    return new VisionEngine(ort, image, words, dim);
  }

  /** CLIP's picture embedding, unit length, from `clipInput` pixels. */
  async embed(pixels: Float32Array): Promise<Float32Array> {
    const input = new this.ort.Tensor('float32', pixels, [1, 3, CLIP_SIDE, CLIP_SIDE]);
    const name = this.image.inputNames.includes('pixel_values') ? 'pixel_values' : this.image.inputNames[0];
    const out = pick(await this.image.run({ [name]: input }), this.image.outputNames, ['image_embeds', 'embed']);
    return normalize(Float32Array.from(out.data as ArrayLike<number>));
  }

  /** The words that fit the picture, best first, with how sure (0–1, summing to at most 1 over all words). */
  rank(embedding: Float32Array, max = 6, floor = 0.035): Tagged[] {
    const sims = matVec(this.words, this.dim, embedding);
    const logits = sims.map((s) => s * 100);
    const probs = softmax(logits);
    const chosen: Tagged[] = [];
    let styles = 0;
    for (const i of topIndexes(probs, 40)) {
      const concept = CONCEPTS[i];
      if (!isTag(concept)) continue;
      if (chosen.length && probs[i] < floor) break;
      if (concept.group === 'style' && styles++ >= 1) continue;
      chosen.push({ word: concept.word, score: probs[i] });
      if (chosen.length >= max) break;
    }
    return chosen;
  }
}

export interface EmojiMeta {
  catalog: (string | { emoji?: string; e?: string })[];
  scale: number;
  bias: number;
  strong_threshold: number;
  max_tokens: number;
}

export interface EmojiFiles {
  model: Uint8Array;
  tokenizer: unknown;
  metadata: unknown;
  vectors: Uint8Array;
}

export interface Suggestion {
  emoji: string;
  score: number;
}

export class EmojiEngine {
  private constructor(
    private readonly ort: OrtLike,
    private readonly session: SessionLike,
    private readonly wordpiece: WordPiece,
    private readonly meta: EmojiMeta,
    private readonly catalog: string[],
    private readonly vectors: Float32Array,
    private readonly dim: number,
  ) {}

  static async load(ort: OrtLike, files: EmojiFiles, options: Record<string, unknown> = {}): Promise<EmojiEngine> {
    const meta = files.metadata as EmojiMeta;
    const catalog = meta.catalog.map((c) => (typeof c === 'string' ? c : (c.emoji ?? c.e ?? '')));
    const npy = readNpy(files.vectors);
    const dim = npy.shape[1];
    if (npy.shape[0] !== catalog.length) throw new Error('The emoji list and its vectors do not match');
    const session = await ort.InferenceSession.create(files.model, options);
    return new EmojiEngine(ort, session, makeWordPiece(files.tokenizer), meta, catalog, npy.data, dim);
  }

  /** The emoji that go with some words, best first. Only those the model is clearly sure of; at least one. */
  async suggest(text: string, max = 6): Promise<Suggestion[]> {
    const { ids, mask } = this.wordpiece.encode(text, this.meta.max_tokens);
    const feeds = {
      input_ids: new this.ort.Tensor('int64', ints(ids), [1, ids.length]),
      attention_mask: new this.ort.Tensor('int64', ints(mask), [1, ids.length]),
    };
    const out = pick(await this.session.run(feeds), this.session.outputNames, ['embedding']);
    const logits = matVec(this.vectors, this.dim, out.data).map((v) => v * this.meta.scale + this.meta.bias);
    const probs = softmax(logits);
    const order = topIndexes(probs, max);
    const strong = order.filter((i) => probs[i] >= this.meta.strong_threshold);
    return (strong.length ? strong : order.slice(0, 1)).map((i) => ({ emoji: this.catalog[i], score: probs[i] }));
  }
}

export interface Finding {
  tags: string[];
  emoji: string[];
}

/** From the words found, the emoji that go with them: the hand-written ones plus whatever the emoji model adds. */
export async function emojiFor(found: Tagged[], finder: EmojiEngine | null, max = 8): Promise<string[]> {
  const weight = new Map<string, number>();
  const add = (emoji: string | undefined, amount: number) => emoji && weight.set(emoji, (weight.get(emoji) ?? 0) + amount);
  const top = found.slice(0, 3);
  for (const { word, score } of top) {
    add(CONCEPTS.find((c) => c.word === word)?.emoji, score * 0.6);
    if (finder) for (const s of await finder.suggest(word, 4)) add(s.emoji, score * s.score * 1.5);
  }
  if (finder && top.length > 1) for (const s of await finder.suggest(top.map((t) => t.word).join(' '), 4)) add(s.emoji, s.score * 0.4);
  return [...weight].sort((a, b) => b[1] - a[1]).slice(0, max).map(([emoji]) => emoji);
}

import { describe, expect, it } from 'vitest';
import { cleanMeta, matches, metaSearchText } from '@stickerkit/core';
import { halfToFloat, readNpy, softmax } from '../src/autotag/math';
import { basicTokens, makeWordPiece } from '../src/autotag/wordpiece';
import { makeClipTokenizer } from '../src/autotag/clipBpe';
import { EmojiEngine, VisionEngine, clipInput, emojiFor, type OrtLike, type SessionLike } from '../src/autotag/engine';
import { CONCEPTS, PROMPTS } from '../src/autotag/vocab';
import { MODELS, totalBytes, urlOf } from '../src/autotag/registry';

/** A .npy file of float16 numbers, built by hand. */
function npy(rows: number, cols: number, values: number[]): Uint8Array {
  const header = `{'descr': '<f2', 'fortran_order': False, 'shape': (${rows}, ${cols}), }`;
  const padded = header + ' '.repeat(64 - ((10 + header.length + 1) % 64)) + '\n';
  const head = new Uint8Array(10 + padded.length);
  head.set([0x93, ...'NUMPY'.split('').map((c) => c.charCodeAt(0)), 1, 0]);
  new DataView(head.buffer).setUint16(8, padded.length, true);
  head.set(new TextEncoder().encode(padded), 10);
  const body = new Uint8Array(values.length * 2);
  const view = new DataView(body.buffer);
  const half = (v: number) => (v === 1 ? 0x3c00 : v === 0 ? 0 : v === -1 ? 0xbc00 : 0x3800); // 1, 0, -1, 0.5
  values.forEach((v, i) => view.setUint16(i * 2, half(v), true));
  return new Uint8Array([...head, ...body]);
}

describe('numbers', () => {
  it('reads half floats', () => {
    expect(halfToFloat(0x3c00)).toBe(1);
    expect(halfToFloat(0xc000)).toBe(-2);
    expect(halfToFloat(0x3800)).toBe(0.5);
  });
  it('reads a float16 npy file', () => {
    const { shape, data } = readNpy(npy(2, 3, [1, 0, -1, 0.5, 1, 0]));
    expect(shape).toEqual([2, 3]);
    expect([...data]).toEqual([1, 0, -1, 0.5, 1, 0]);
  });
  it('softmax sums to one', () => {
    const p = softmax([1, 2, 3]);
    expect(p[0] + p[1] + p[2]).toBeCloseTo(1);
    expect(p[2]).toBeGreaterThan(p[1]);
  });
});

describe('word pieces', () => {
  const tokenizer = { model: { vocab: { '[PAD]': 0, '[UNK]': 100, '[CLS]': 101, '[SEP]': 102, happy: 5, cat: 6, play: 7, '##ing': 8, '##s': 9, cafe: 10 } } };
  it('lowercases, strips accents and splits punctuation', () => {
    expect(basicTokens('Café, HAPPY!')).toEqual(['cafe', ',', 'happy', '!']);
  });
  it('cuts words into pieces and wraps them', () => {
    const { ids } = makeWordPiece(tokenizer).encode('Happy playing cats', 32);
    expect(ids).toEqual([101, 5, 7, 8, 6, 9, 102]);
  });
  it('uses unknown for what it cannot cut and truncates', () => {
    expect(makeWordPiece(tokenizer).encode('zzz', 32).ids).toEqual([101, 100, 102]);
    expect(makeWordPiece(tokenizer).encode('cat cat cat cat', 4).ids).toEqual([101, 6, 6, 102]);
  });
});

describe('CLIP tokenizer', () => {
  it('merges by rank and pads', () => {
    const vocab: Record<string, number> = { '<|startoftext|>': 49406, '<|endoftext|>': 49407, h: 1, e: 2, y: 3, 'y</w>': 4, he: 5, 'hey</w>': 6 };
    const tok = makeClipTokenizer({ model: { vocab, merges: ['h e', 'he y</w>'] } });
    const { ids } = tok.encode('Hey');
    expect(ids.slice(0, 3)).toEqual([49406, 6, 49407]);
    expect(ids).toHaveLength(77);
    expect(ids[3]).toBe(0);
  });
});

describe('vocabulary', () => {
  it('has a prompt per word, with emoji where given', () => {
    expect(PROMPTS).toHaveLength(CONCEPTS.length);
    expect(CONCEPTS.find((c) => c.word === 'thumbs up')?.emoji).toBe('👍');
    expect(CONCEPTS.find((c) => c.word === 'in love')?.emoji).toBe('😍');
    expect(CONCEPTS.find((c) => c.word === 'pixel art')?.emoji).toBeUndefined();
    expect(new Set(CONCEPTS.map((c) => c.word)).size).toBe(CONCEPTS.length);
  });
});

/** Stands in for onnxruntime: every word gets its own axis, and a picture can point at any axis. */
function fakeOrt(dim: number, pictureAxis: () => number): OrtLike {
  class Tensor {
    constructor(
      public type: string,
      public data: ArrayLike<number> | BigInt64Array,
      public dims: number[],
    ) {}
  }
  let batchStart = 0;
  const text: SessionLike = {
    inputNames: ['input_ids'],
    outputNames: ['text_embeds'],
    async run(feeds) {
      const rows = (feeds.input_ids as Tensor).dims[0];
      const out = new Float32Array(rows * dim);
      for (let r = 0; r < rows; r++) out[r * dim + ((batchStart + r) % dim)] = 1;
      batchStart += rows;
      return { text_embeds: { data: out } };
    },
  };
  const image: SessionLike = {
    inputNames: ['pixel_values'],
    outputNames: ['image_embeds'],
    async run() {
      const out = new Float32Array(dim);
      out[pictureAxis()] = 1;
      return { image_embeds: { data: out } };
    },
  };
  let created = 0;
  return { Tensor: Tensor as unknown as OrtLike['Tensor'], InferenceSession: { create: async () => (created++ === 0 ? image : text) } };
}

describe('vision engine', () => {
  const tokenizer = { model: { vocab: { '<|startoftext|>': 49406, '<|endoftext|>': 49407 }, merges: [] } };
  it('names the word the picture points at, builds the word table once, and keeps it', async () => {
    const dim = CONCEPTS.length;
    const target = CONCEPTS.findIndex((c) => c.word === 'cat');
    let saved: Float32Array | null = null;
    const ort = fakeOrt(dim, () => target);
    const engine = await VisionEngine.load(ort, { vision: new Uint8Array(1), text: new Uint8Array(1), tokenizer }, null, async (t) => void (saved = t));
    expect(saved).not.toBeNull();
    const tags = engine.rank(await engine.embed(new Float32Array(3 * 224 * 224)));
    expect(tags[0].word).toBe('cat');
    // Next time the table comes from storage and the text half is not touched.
    const again = await VisionEngine.load(fakeOrt(dim, () => target), { vision: new Uint8Array(1), text: new Uint8Array(0), tokenizer: null }, saved, async () => undefined);
    expect((await again.rank(await again.embed(new Float32Array(3 * 224 * 224))))[0].word).toBe('cat');
  });
  it('turns pixels into normalised planes', () => {
    const out = clipInput(new Uint8ClampedArray(224 * 224 * 4).fill(255));
    expect(out).toHaveLength(3 * 224 * 224);
    expect(out[0]).toBeCloseTo((1 - 0.48145466) / 0.26862954);
  });
});

describe('emoji engine', () => {
  const catalog = ['😀', '🐱', '🔥'];
  const meta = { catalog, scale: 20, bias: 0, strong_threshold: 0.3, max_tokens: 32 };
  const tokenizer = { model: { vocab: { '[CLS]': 101, '[SEP]': 102, '[UNK]': 100, cat: 6, fire: 7 } } };
  // 3 emoji, 3 dimensions, identity: a word's embedding picks that emoji.
  const vectors = npy(3, 3, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const ort: OrtLike = {
    Tensor: class {
      constructor(
        public type: string,
        public data: ArrayLike<number> | BigInt64Array,
      ) {}
    } as unknown as OrtLike['Tensor'],
    InferenceSession: {
      create: async () => ({
        inputNames: ['input_ids', 'attention_mask'],
        outputNames: ['embedding'],
        async run(feeds) {
          const ids = Array.from((feeds.input_ids as unknown as { data: BigInt64Array }).data, Number);
          const e = new Float32Array(3);
          if (ids.includes(6)) e[1] = 1;
          else if (ids.includes(7)) e[2] = 1;
          else e[0] = 1;
          return { embedding: { data: e } };
        },
      }),
    },
  };
  it('picks the strongest emoji and falls back to the best one', async () => {
    const engine = await EmojiEngine.load(ort, { model: new Uint8Array(1), tokenizer, metadata: meta, vectors });
    expect((await engine.suggest('cat'))[0].emoji).toBe('🐱');
    expect((await engine.suggest('fire'))[0].emoji).toBe('🔥');
    expect(await engine.suggest('nothing known')).toHaveLength(1);
  });
  it('combines built-in emoji with the finder, and works without the finder', async () => {
    const engine = await EmojiEngine.load(ort, { model: new Uint8Array(1), tokenizer, metadata: meta, vectors });
    expect((await emojiFor([{ word: 'cat', score: 0.8 }], null))[0]).toBe('🐱');
    expect(await emojiFor([{ word: 'cat', score: 0.8 }, { word: 'fire', score: 0.1 }], engine)).toContain('🔥');
    expect(await emojiFor([{ word: 'pixel art', score: 0.9 }], null)).toEqual([]);
  });
  it('refuses vectors that do not match the list', async () => {
    await expect(EmojiEngine.load(ort, { model: new Uint8Array(1), tokenizer, metadata: { ...meta, catalog: ['😀'] }, vectors })).rejects.toThrow();
  });
});

describe('stored tags', () => {
  it('cleans and limits what is kept', () => {
    const clean = cleanMeta({ autoTags: ['Cat', 'cat', ' happy ', '', 5], autoEmoji: ['🐱', 'x', '😀', '🔥', '🎉', '👍', '👎', '💀', '🙏', '🥺'], autoBy: 'clip-b32@1' });
    expect(clean.autoTags).toEqual(['cat', 'happy']);
    expect(clean.autoEmoji).toHaveLength(8);
    expect(clean.autoBy).toBe('clip-b32@1');
  });
  it('is found by words and by emoji', () => {
    const fields = metaSearchText({ autoTags: ['thumbs up'], autoEmoji: ['👍'] });
    expect(matches('thumbs', fields)).toBe(true);
    expect(matches('👍', fields)).toBe(true);
    expect(matches('banana', fields)).toBe(false);
  });
});

describe('model list', () => {
  it('points at pinned, fetchable files', () => {
    expect(urlOf(MODELS.emoji, MODELS.emoji.files[0])).toBe('https://huggingface.co/vinteai/EmojiFinder/resolve/4d9c65759cafceb7fd9d09cdea17b099212bc331/model.onnx');
    expect(totalBytes(MODELS.vision)).toBeGreaterThan(100e6);
  });
});

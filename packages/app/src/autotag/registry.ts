// The models StickerKit can use for automatic tags, and where they come from. Nothing here ships inside the app: each
// one is fetched only when the person asks for it, from a pinned copy on Hugging Face, checked, and kept on the device.
//
// Licences (all permissive; the models' own LICENSE files are cached next to them):
//  - CLIP ViT-B/32 (OpenAI, MIT) as exported to ONNX by the transformers.js project (Xenova/clip-vit-base-patch32).
//  - EmojiFinder v2 (vinteai, Apache-2.0; built on all-MiniLM-L6-v2, Apache-2.0; emoji names from Unicode CLDR / emojilib, MIT).
// Sizes are the download, in bytes, as listed on the model pages; `sha256` is filled in by scripts/pin-models.mjs.

import pins from './pins.json';

export type ModelId = 'vision' | 'emoji';

export interface ModelFile {
  /** Path inside the repository. */
  path: string;
  bytes: number;
  /** Lower-case hex SHA-256. When present the file is refused unless it matches. */
  sha256?: string;
}

export interface ModelInfo {
  id: ModelId;
  label: string;
  /** One line a person can read: what it does for them. */
  about: string;
  repo: string;
  /** A commit, so what is downloaded never changes under us. */
  revision: string;
  /** Bumped when files or how they are used change; an installed copy with an older number is offered an update. */
  version: number;
  license: string;
  files: ModelFile[];
}

export const HF = 'https://huggingface.co';

const BASE: Record<ModelId, ModelInfo> = {
  vision: {
    id: 'vision',
    label: 'Picture reader',
    about: 'Looks at each sticker and says what it shows: a cat, a thumbs up, feeling happy.',
    repo: 'Xenova/clip-vit-base-patch32',
    revision: 'main',
    version: 1,
    license: 'MIT (OpenAI CLIP)',
    files: [
      { path: 'onnx/vision_model_quantized.onnx', bytes: 88_000_000 },
      { path: 'onnx/text_model_quantized.onnx', bytes: 64_000_000 },
      { path: 'tokenizer.json', bytes: 2_200_000 },
    ],
  },
  emoji: {
    id: 'emoji',
    label: 'Emoji finder',
    about: 'Turns the words a sticker was given into the emoji that go with it, for search and for sticker packs.',
    repo: 'vinteai/EmojiFinder',
    revision: '4d9c65759cafceb7fd9d09cdea17b099212bc331',
    version: 2,
    license: 'Apache-2.0 (EmojiFinder v2)',
    files: [
      { path: 'model.onnx', bytes: 45_200_000 },
      { path: 'tokenizer.json', bytes: 712_000 },
      { path: 'metadata.json', bytes: 349_000 },
      { path: 'emoji_vectors.npy', bytes: 1_480_000 },
    ],
  },
};

type Pins = Partial<Record<ModelId, { revision?: string; files?: Record<string, { bytes: number; sha256: string }> }>>;

/** The list above with what scripts/pin-models.mjs found: the exact commit, and each file's true size and checksum. */
export const MODELS: Record<ModelId, ModelInfo> = Object.fromEntries(
  (Object.keys(BASE) as ModelId[]).map((id) => {
    const pin = (pins as Pins)[id];
    const model = BASE[id];
    return [id, { ...model, revision: pin?.revision ?? model.revision, files: model.files.map((f) => ({ ...f, ...pin?.files?.[f.path] })) }];
  }),
) as Record<ModelId, ModelInfo>;

export const MODEL_IDS = Object.keys(MODELS) as ModelId[];
export const totalBytes = (model: ModelInfo) => model.files.reduce((n, f) => n + f.bytes, 0);
export const urlOf = (model: ModelInfo, file: ModelFile) => `${HF}/${model.repo}/resolve/${model.revision}/${file.path}`;

export function sizeLabel(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

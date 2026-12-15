# Smart tags (automatic words and emoji)

Reads each sticker **on the device** and stores two kinds of tags, so a sticker can be found by words or by emoji and
sticker packs get their emoji. Pictures are never uploaded. Nothing is bundled: the helpers are downloaded when the
person asks (first-run offer, More > Smart tags, or "Read this sticker"), and can be deleted again.

## What is stored (core/meta.ts, rides through sync, backup and packs like the other metadata)

| field | meaning |
| --- | --- |
| `autoTags` | words the picture model found (max 16), shown and removable in Details > Smart tags |
| `autoEmoji` | up to 8 emoji candidates, best first |
| `emoji` | the existing field (max 3) that packs read. Filled from `autoEmoji` only when the person has chosen none |
| `autoBy` | which pipeline wrote them (`clip-b32@1`), or `unreadable`. Present means "looked at" |

Search (`metaSearchText`) covers `autoTags`, `autoEmoji` and `emoji`, so typing "thumbs" or 👍 both work. Pack
manifests list `autoTags` with the sticker's tags. `autoBy` and the auto fields are never written into shared files.

## Pipeline (packages/app/src/autotag/)

1. `jobs.ts` / `runner.ts`: download and batch tagging live outside any screen. Skips stickers with `autoBy`, can stop,
   keeps the app usable. New stickers added after the download are tagged automatically (setting, default on).
2. `imagePrep.ts`: the sticker's thumbnail (or file), fitted whole into a white 224 px square. Animated: first frame.
3. `worker.ts`: onnxruntime-web (WASM) in a worker. `engine.ts` is runtime-agnostic and is what CI runs on real models.
4. **Picture model: CLIP ViT-B/32** (MIT), int8 ONNX. The word list in `vocab.ts` (about 400 sticker-ish words, each with
   an emoji where one fits) is turned into vectors once from its sentences ("a sticker of a cat") by CLIP's text half and
   cached; after that a picture is one image pass and a dot product against the list.
5. **Emoji model: EmojiFinder v2** (vinteai, Apache-2.0): MiniLM sentence embedding, 1,923 emoji, scoring per its
   INTEGRATION.md (softmax of `vectors @ embedding * scale + bias`). Each top tag is mapped to emoji and combined with
   the built-in emoji next to the word. If it is not downloaded (or fails to load) the built-in emoji are used.

## Models (`registry.ts`, checksums in `pins.json`)

| id | repo | download |
| --- | --- | --- |
| vision | Xenova/clip-vit-base-patch32 (vision 89 MB, text 65 MB, tokenizer 2 MB) | 156 MB |
| emoji | vinteai/EmojiFinder (model 45 MB, tokenizer, metadata, vectors) | 48 MB |

`store.ts` downloads each file (progress, cancel), refuses short files and checksum mismatches, keeps them in Cache
Storage (`sticker-kit-autotag-models`), reports storage use, deletes, and offers an update when `version` in the
registry moves past the installed one. `scripts/pin-models.mjs` (run by the workflow) fills `pins.json` with the exact
Hugging Face commit and SHA-256 of every file.

## Testing

* `packages/app/test/autotag.test.ts`: tokenizers, npy reader, scoring, engines against stand-in runtimes, stored tags.
* `.github/workflows/autotag-models.yml` downloads the real models and runs `scripts/autotag-smoke.mjs` (cats, tiger,
  football photos) on onnxruntime-node and on onnxruntime-web (WebAssembly, what the app runs). Measured on a CI core:
  about 0.1 s per picture on WASM; first-time word table 4 s (native) to 26 s (WASM, one thread).
* `e2e/smart_tags.py`: the offer and the settings sheet on a phone-size screen.

## Not done / ideas

* Text in stickers (OCR) and sentence captions: Florence-2-base (MIT, about 250 MB quantised) does both through
  transformers.js but is slow on phones without WebGPU. Left as an optional second model; the registry takes more.
* WebGPU for the picture model (faster on recent Chrome). Phones run WASM, single thread unless the page is
  cross-origin-isolated.
* English only. Real phone timings are unmeasured.

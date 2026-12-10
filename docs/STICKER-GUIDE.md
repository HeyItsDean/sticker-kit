# Sticker guide: sizes, formats and squeezing

What each place wants from a sticker, which compression tricks work, and what Sticker Kit does about it. Limits were checked
on 10 Dec 2026 against the sources linked in each row; platforms change them, so treat a number as the last one we saw.

## Limits by platform

| Where | Picture | Size limit | Moving pictures | Source |
| --- | --- | --- | --- | --- |
| WhatsApp stickers | Exactly 512 × 512, WebP, see-through background, 8 px white outline suggested | 100 KB still, 500 KB moving, 50 KB tray icon (96 × 96) | Animated WebP, at most 10 s, each frame at least 8 ms | [WhatsApp/stickers](https://github.com/WhatsApp/stickers/blob/master/Android/README.md) |
| Telegram stickers | PNG or WebP, one side exactly 512 px, the other 512 or less | No file limit stated for stills | Video: WebM VP9, no audio, up to 30 fps, at most 3 s, **256 KB**. Animated: Lottie `.tgs`, 512 × 512, at most 3 s, **64 KB**, 60 fps | [Telegram stickers](https://core.telegram.org/stickers), [WebM/VP9 encoding](https://core.telegram.org/stickers/webm-vp9-encoding) |
| Telegram emoji | Exactly 100 × 100 | Same as stickers | Same as stickers | same |
| Discord stickers | Exactly 320 × 320, PNG or APNG | 512 KB, up to 60 fps. Needs a boosted server | APNG (not GIF) | [Discord help](https://support.discord.com/hc/articles/4402687377815) |
| Discord emoji | 128 × 128 shown | 256 KiB. JPEG, PNG, GIF, WebP and AVIF are accepted | GIF or animated WebP | [Discord developers](https://docs.discord.com/developers/resources/emoji.md) |
| Slack emoji | Square, transparent background works best | Under 128 KB. JPG, PNG, GIF | Animated GIF, up to 50 frames | [Slack help](https://slack.com/help/articles/206870177-Create-custom-emoji) |
| Signal stickers | Resized to 512 × 512, PNG or WebP, 16 px margin suggested | 300 KB each | APNG (not GIF), at most 3 s, 30 or 60 fps, loop cleanly | [Signal help](https://support.signal.org/hc/en-us/articles/360031836512-Stickers) |
| iMessage stickers | Formats and dimensions not restated in the source; check Apple's current Messages docs | Under 500 KB for the whole file, for an animated PNG too (a 2016 Apple staff answer, so recheck) | The 500 KB applies to the whole animation | [Apple forums](https://developer.apple.com/forums/thread/50394) |
| Google Slides | Insert > Image, or Insert > Image > GIFs and stickers | No limit published | GIF plays in Slides. Animated WebP is not something Slides is documented to play, so convert to GIF first | [Workspace Updates](https://workspaceupdates.googleblog.com/2023/11/add-gifs-and-stickers-in-google-slides.html) |

Two habits that show up in every row: make the first frame say it all (WhatsApp and Signal show it as a still on older
phones), and make the loop seamless.

## Which format when

| Format | Colours and edges | Typical size | Works in | Notes |
| --- | --- | --- | --- | --- |
| **WebP** (lossy or lossless, animated) | Full colour, soft see-through edges | Smallest by a wide margin | WhatsApp, Telegram stills, Discord emoji, Signal, every current browser | Lossless wins for flat artwork, lossy wins for photos and video. Animated WebP is what WhatsApp wants. |
| **GIF** | 256 colours per picture, edges are on or off | Biggest | Everything, including Slides and old apps | Use when somewhere only takes GIF. |
| **APNG** | Full colour, soft edges | Between GIF and WebP | Discord stickers, Signal, iMessage, browsers | Not accepted by WhatsApp or Slack. |
| **PNG** | Full colour, soft edges | Large for photos, tiny for flat art | Everywhere | A palette PNG (pngquant-style) is often 60 to 70% smaller. |
| **WebM VP9 / AV1** | Video | Smallest for long clips | Telegram video stickers, browsers | See "What is feasible" below. |
| **Lottie / TGS** | Vector, tiny | 64 KB cap on Telegram | Telegram only (and Discord's Lottie) | Made in an animation tool, not converted from a picture. |

## How files get small

These are the tricks the best tools use, and which ones Sticker Kit does.

| Trick | What it is | In Sticker Kit |
| --- | --- | --- |
| Lossy WebP | libwebp (VP8 key frames), quality 1 to 100, `method` 0 to 6 effort | Yes, libwebp compiled to WebAssembly ([jSquash](https://github.com/discourse/jSquash), Squoosh's codecs). Sharp YUV on, softer alpha |
| Lossless WebP | libwebp's lossless mode. Often best for flat art | Yes, and tried automatically beside lossy when you have not chosen |
| Near-lossless | Lossless with tiny pixel changes allowed for a smaller file ([cwebp options](https://developers.google.com/speed/webp/docs/cwebp)) | Used as a step when a lossless file has to fit a size |
| Palette quantising | Pick the best 16 to 256 colours, map every pixel to them. What pngquant and gifski do | Yes, for GIF, APNG and PNG |
| Dithering | Hides banding from a small palette. Ordered (Bayer) is stable between frames, error diffusion (Floyd–Steinberg) looks smoother | Yes: None, Light (ordered), Full (diffusion) |
| Shared palette and "only what changed" frames | One colour table, and each frame stores only the box that changed, with unchanged pixels see-through (gifsicle's optimiser) | Yes for GIF, and the same idea for APNG and animated WebP (changed box only) |
| Ignoring small colour wobble | Treat colours within a small distance of the last frame as unchanged (gifsicle's lossy mode does the same idea) | Yes, "Ignore small colour changes" |
| Fewer frames | Cap the frame rate, or keep every Nth frame. The dropped frame's time goes to its neighbour so the pace holds | Yes |
| Smaller picture | Scale down. Biggest saver, so it comes last | Yes |
| Target size search | Try the gentlest settings first, then rougher, then fewer frames, then smaller, and stop at the first that fits | Yes, single and bulk |
| gifski's temporal dithering, lossy LZW | Even better GIFs, but needs the native gifski or gifsicle build ([gifski](https://gif.ski/)) | No (see below) |
| oxipng / zopfli | Squeeze PNG's deflate data harder | Partly: PNG rows pick the best filter and use level 9 deflate. Not zopfli |
| AVIF | Smallest stills | No. Almost nothing a sticker goes to takes it (Discord emoji does) |

## What is feasible where

| | Browser and PWA | Chrome and Firefox extension | Android app (Capacitor WebView) |
| --- | --- | --- | --- |
| libwebp WASM (WebP in and out) | Yes, in a worker | Yes (MV3 allows WebAssembly by default) | Yes |
| GIF, APNG, PNG writers (plain JavaScript) | Yes | Yes | Yes |
| Decoding an animated WebP | Yes, frame by frame ourselves. The browser's `ImageDecoder` has only [limited availability](https://developer.mozilla.org/en-US/docs/Web/API/ImageDecoder), so we do not rely on it | Yes | Yes |
| Off the main thread | Web Worker | Web Worker | Web Worker |
| ffmpeg.wasm for WebM | Possible but heavy (its WebAssembly core is large in our experience, and it is marked experimental in its [README](https://github.com/ffmpegwasm/ffmpeg.wasm); multi-thread needs cross-origin isolation) | Same, and larger extension | Same on a phone: slow and memory hungry |
| WebM through `MediaRecorder` | VP8/VP9 yes, but real-time only, so slow, no size control, no alpha | Same | Same |
| gifsicle / gifski WASM | Possible, adds a second toolchain | Same | Same |

That is why Sticker Kit writes GIF, APNG and PNG itself and uses libwebp for WebP: two small WebAssembly files (the encoder is about
280 to 350 KB, the decoder about 130 KB) works the same on every target. **WebM (Telegram video stickers) and AV1 are not
included.** Telegram's own limit (VP9, 256 KB, 3 s) needs a real two-pass encoder; the honest route is a desktop (Tauri)
build that ships ffmpeg, which is a separate piece of work.

## Plain-language advice

1. **Pick the format the place wants first**, then squeeze. WhatsApp: animated WebP. Discord stickers: APNG. Slack and Slides: GIF.
2. **Make it small on screen.** Almost every chat shows stickers at 128 to 256 px. A 512 px file shown at 160 px is paying for pixels nobody sees.
3. **Flat artwork: lossless WebP or a palette.** **Photos and video: lossy WebP at 70 to 85.**
4. **Fewer frames beat fewer colours.** 12 to 15 fps looks fine for a sticker. Going from 30 to 15 halves the file.
5. **Keep the background still** if you can. Only the part that moves is stored.
6. **Trim the loop.** Cut dead frames at the start and end, and make the last frame lead into the first.
7. **Keep the original.** Sticker Kit always keeps it behind an edit, so you can squeeze again later from the best copy, never from an already squeezed one.

## Presets in Make smaller

WhatsApp, WhatsApp tray icon, Telegram, Telegram emoji, Discord sticker, Discord emoji, Slack emoji, Signal and iMessage match the
table above, and the moving-picture format is picked for you (WhatsApp WebP, Discord stickers and Signal APNG, Discord
emoji and Slack GIF). Telegram's WebM and Lottie rows are the only ones the app cannot produce.

## Where it lives in the code

* `packages/app/src/compress/` has the encoders (`gifout.ts`, `png.ts`, `webpout.ts`, `webp.ts` for the container, `palette.ts`), the frame tools (`frames.ts`), the size search (`encode.ts`, `still.ts`) and the worker (`worker.ts`, `client.ts`).
* The editors' Compress tab is `components/CompressPanel.tsx`. Bulk is `components/ShrinkSheet.tsx` with `shrink/`.
* Platform limits for the bulk presets are in `shrink/presets.ts`.

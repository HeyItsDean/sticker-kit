# Sticker guide: sizes, formats and squeezing

What each place wants from a sticker, which compression tricks work, and what Sticker Kit does about it. Limits were checked
on 10 Dec 2026 against the sources linked in each row; platforms change them, so treat a number as the last one we saw.

## Limits by platform

Every number below lives in one file, `packages/app/src/platforms/profiles.json` (version 1.0.0, checked 10 Dec 2026).
Make smaller, **Export for…**, the checker and this table all read it, so changing a limit there changes it everywhere.
Where a source says "KB" we use 1 KB = 1000 bytes, the safer reading: a file that fits that way fits either way.
These are guides, not guarantees: platforms change limits without notice, so a "pass" means "meets the published rules".

| Where | Still | Moving | Source |
| --- | --- | --- | --- |
| WhatsApp stickers | WebP, exactly 512 × 512, up to 100 KB. See-through background, 8 px white outline suggested | Animated WebP, 512 × 512, up to 500 KB, at most 10 s, each frame at least 8 ms | [WhatsApp/stickers](https://github.com/WhatsApp/stickers) |
| WhatsApp tray icon | WebP or PNG, exactly 96 × 96, up to 50 KB | none | same |
| Telegram stickers | WebP or PNG, one side exactly 512, up to 512 KB | Video: **WebM VP9** with see-through, one side exactly 512, up to 256 KB, 3 s, 30 fps, no audio. Sticker Kit makes it where the browser has a VP9 encoder (see "Video and Lottie stickers"). Vector `.tgs`: Lottie, 512 × 512, 64 KB, 3 s, 60 fps, made from a Lottie sticker | [Telegram stickers](https://core.telegram.org/stickers), [import](https://core.telegram.org/import-stickers), [WebM/VP9](https://core.telegram.org/stickers/webm-vp9-encoding) |
| Telegram emoji | PNG or WebP, exactly 100 × 100, up to 128 KB (our working limit) | none | same |
| Signal | PNG or WebP, up to 512 × 512 on a square canvas, up to 300 KB, 16 px margin suggested | APNG (not GIF or WebP), up to 3 s, 30 or 60 fps, loops cleanly, up to 300 KB | [Signal help](https://support.signal.org/hc/en-us/articles/360031836512-Stickers) |
| Discord stickers | PNG, exactly 320 × 320, up to 512 KB | APNG or GIF, 320 × 320, up to 512 KB, at most 5 s. Needs a boosted server | [Discord blog](https://discord.com/blog/how-to-create-upload-your-own-stickers-on-discord), [API](https://discord.com/developers/docs/resources/sticker) |
| Discord emoji | JPEG, PNG or WebP, shown at 128 px, up to 256 KiB | GIF or animated WebP | [Discord developers](https://docs.discord.com/developers/resources/emoji.md) |
| Slack emoji | PNG, JPG or WebP, square, 128 × 128, up to 128 KB | Animated GIF, up to 50 frames | [Slack help](https://slack.com/help/articles/206870177-Create-custom-emoji) |
| iMessage | PNG or JPEG, square, 300, 408 or 618 px, under 500 KB | APNG or GIF, same sizes, under 500 KB | [Apple Messages](https://developer.apple.com/documentation/messages/adding-your-sticker-packs-to-messages) |
| LINE | PNG, up to 370 × 320, up to 1 MB. Main image 240 × 240, tab image 96 × 74 | APNG, up to 320 × 270, up to 1 MB, at most 4 s, 5 to 20 frames, loops 1 to 4 times | [static](https://creator.line.me/en/guideline/sticker/), [animated](https://creator.line.me/en/guideline/animationsticker/) |
| X / Twitter | PNG or JPEG, up to 5 MB | GIF, 15 MB on web but 5 MB on mobile, so 5 MB | [X help](https://help.x.com/en/using-x/posting-gifs-and-pictures) |
| GIPHY | none (needs a moving GIF) | GIF, up to 100 MB, at most 15 s, best at 6 s or less, loops forever, at least 2 frames, see-through first frame | [best practices](https://support.giphy.com/hc/en-us/articles/360019683472-Sticker-Best-Practices), [approval](https://support.giphy.com/hc/en-us/articles/360029960931-Requirements-for-Sticker-Approval) |
| Google Slides | Insert > Image, or Insert > Image > GIFs and stickers. No limit published | GIF plays in Slides. Animated WebP is not documented to play, so convert to GIF first | [Workspace Updates](https://workspaceupdates.googleblog.com/2023/11/add-gifs-and-stickers-in-google-slides.html) |

Not in Sticker Kit's export list: Facebook Messenger, Instagram, Snapchat, TikTok and similar. They have native sticker
tools and no public rules for importing a third-party pack, so there is nothing safe to check against. Send them a GIF or PNG.

### Where the sources disagree

- **Telegram still file size.** The main stickers page states no limit; the import page says 512 KB. We use 512 KB.
- **Discord sticker formats.** The blog names PNG and APNG; the API also lists GIF and Lottie. We make PNG and APNG, and accept a GIF.
- **iMessage.** Apple's current page lists the three square sizes and the 500 KB budget; the 500 KB figure also comes from an older Apple answer, so recheck it before relying on it.
- **Kilobytes.** Most sources write "KB" without saying 1000 or 1024. Discord emoji says KiB, so that one is 262,144 bytes.

### The checker

Export checks every file it makes (and every file that already fits) against the same profile: the real file format from
its bytes, size in pixels, file size, play time, frames a second, frame count, loop count and whether it has a
see-through channel. Each check comes out **Ready**, **Check** (works, but not what the platform recommends) or **Misses a rule**,
with what to change. It reads the file's own headers, so a PNG that is named `.webp` is caught. "See-through" means the file has an
alpha channel or a transparent colour, not that any pixel is actually clear.

Two habits that show up in every row: make the first frame say it all (WhatsApp and Signal show it as a still on older
phones), and make the loop seamless.

## Which format when

| Format | Colours and edges | Typical size | Works in | Notes |
| --- | --- | --- | --- | --- |
| **WebP** (lossy or lossless, animated) | Full colour, soft see-through edges | Smallest by a wide margin | WhatsApp, Telegram stills, Discord emoji, Signal, every current browser | Lossless wins for flat artwork, lossy wins for photos and video. Animated WebP is what WhatsApp wants. |
| **GIF** | 256 colours per picture, edges are on or off | Biggest | Everything, including Slides and old apps | Use when somewhere only takes GIF. |
| **APNG** | Full colour, soft edges | Between GIF and WebP | Discord stickers, Signal, iMessage, browsers | Not accepted by WhatsApp or Slack. |
| **PNG** | Full colour, soft edges | Large for photos, tiny for flat art | Everywhere | A palette PNG (pngquant-style) is often 60 to 70% smaller. |
| **WebM VP9** | Video, with see-through as a second stream | A few dozen KB for a 3 s sticker | Telegram video stickers, browsers | Made by the browser's own encoder. See "Video and Lottie stickers". |
| **Lottie / TGS** | Vector, tiny | 64 KB cap on Telegram | Telegram only (and Discord's Lottie) | Made in an animation tool, not converted from a picture. Sticker Kit opens, plays and exports it. |

## How files get small

These are the tricks the best tools use, and which ones Sticker Kit does.

| Trick | What it is | In Sticker Kit |
| --- | --- | --- |
| Lossy WebP | libwebp (VP8 key frames), quality 1 to 100, `method` 0 to 6 effort | Yes, libwebp compiled to WebAssembly ([jSquash](https://github.com/discourse/jSquash), Squoosh's codecs). Method 6 for the kept file, sharp YUV on, see-through layer at full quality (`alpha_quality` 100, best alpha filtering), image hint set from what the picture is |
| Lossless WebP | libwebp's lossless mode. Often best for flat art | Yes. Flat artwork and gradients try it automatically beside lossy; photographs skip it (it is never close for them and costs time) |
| Lossy and lossless frames mixed | Each frame of an animated WebP is stored whichever way is smaller (libwebp's animation tool calls this `min_size` / mixed mode) | Yes, automatically for gradients, and as one of the tries for flat animations |
| Near-lossless | Lossless with tiny pixel changes allowed for a smaller file ([cwebp options](https://developers.google.com/speed/webp/docs/cwebp)) | Yes: a "Near-lossless" choice with a closeness slider (Compress tab), tried automatically for gradients, and used as a step when a lossless file has to fit a size |
| Palette quantising | Pick the best 16 to 256 colours, map every pixel to them. What pngquant and gifski do | Yes, for GIF, APNG and PNG. A picture with no more colours than the palette holds keeps every colour exactly (no rounding), and a plain PNG with 256 or fewer colours-with-opacity is stored as an exact palette, soft edges included |
| See-through cutoff | Which partly see-through pixels become solid or clear when a format only has on and off (GIF, palette APNG) | Yes, "See-through cutoff" under More options (default 50%) |
| Dithering | Hides banding from a small palette. Ordered (Bayer) is stable between frames, error diffusion (Floyd–Steinberg) looks smoother | Yes: None, Light (ordered), Full (diffusion) |
| Shared palette and "only what changed" frames | One colour table, and each frame stores only the box that changed, with unchanged pixels see-through (gifsicle's optimiser) | Yes for GIF, and the same idea for APNG and animated WebP (changed box only) |
| Ignoring small colour wobble | Treat colours within a small distance of the last frame as unchanged (gifsicle's lossy mode does the same idea) | Yes, "Ignore small colour changes" |
| Fewer frames | Cap the frame rate, or keep every Nth frame. The dropped frame's time goes to its neighbour so the pace holds | Yes |
| Smaller picture | Scale down. Biggest saver, so it comes last | Yes |
| Target size search | Try the gentlest settings first, then rougher, then fewer frames, then smaller, and stop at the first that fits | Yes, single and bulk |
| gifski's temporal dithering, lossy LZW | Even better GIFs, but needs the native gifski or gifsicle build ([gifski](https://gif.ski/)) | No (see below) |
| oxipng | Tries row filters and tighter deflate, shrinks colour type and bit depth, drops unused colours, all without changing a pixel | Yes: [oxipng](https://github.com/shssoichiro/oxipng) compiled to WebAssembly (jSquash), about 0.16 MB, run on the kept PNG and APNG file only |
| zopfli | Even slower deflate | No |
| AVIF | Smallest stills | Yes, as an extra: "Make an AVIF copy" under More options in a still's Compress tab, downloaded as a `.avif` file. It is not stored in the library because chat apps do not take it. The encoder is 3.5 MB and is fetched only when asked. Animated AVIF and JPEG XL are not included (see below) |
| Always start from the best copy | Never squeeze a file that was already squeezed | Yes: the Compress tab, Export for… and bulk all start from the sticker's untouched original when it was only ever compressed. A sticker that was also edited (cropped, cut out, retimed) starts from its edited file, because the edit cannot be replayed in every case |
| Content-aware choice | Flat art, pixel art, gradients and photos shrink best in different ways | Yes: a quick look at the picture (colour count, how many neighbouring pixels are equal or nearly equal) picks which ways to try. See "Measured" below |

## Measured

Sizes below were measured, not estimated, on a generated set of pictures (`packages/app/test/helpers/corpus.ts`: a flat cartoon,
line art, pixel art, a photographic cutout made of smooth and fine noise, gradients, text-like strokes, and two animations). They are
made in code with a fixed random seed, so the same pixels come out each time. They stand for kinds of pictures; they are **not** a
photo library, and a real photograph cutout will behave a bit differently. Re-run with
`BENCH=1 pnpm vitest run packages/app/test/bench.test.ts`.

SSIM is structural similarity on a 192 px sample (1.000 is identical); the time is wall clock for the whole Best fit on a cloud
container's CPU, so a phone will be slower. Sizes are in KB (1 KB = 1024 bytes). The stills are 384 px (pixel art 256 px),
the animations 256 px with 24 and 12 frames.

**Stills.** "PNG plain" is the app's own PNG writer (already an exact palette when the picture has 256 or fewer colours-with-opacity).
"First estimate" is the quick low-effort try that shows while the real file is made.

| Picture | Looks like | PNG plain | PNG optimised | WebP 80 (SSIM) | WebP near-lossless 60 (SSIM) | Best fit (SSIM) | first estimate | AVIF 80 | Best fit time |
|---|---|---|---|---|---|---|---|---|---|
| Flat cartoon | flat (177 col) | 6.6 | 5.7 | 9.6 (1.000) | 4.2 (1.000) | **4.2** (1.000) WebP lossless | 4.4 | 6.4 | 1204 ms |
| Line art | flat (1 col) | 6.7 | 5.9 | 5.2 (1.000) | 4.8 (1.000) | **4.9** (1.000) WebP lossless | 4.9 | 15.0 | 1007 ms |
| Pixel art | pixel (15 col) | 1.1 | 0.8 | 2.5 (0.952) | 0.8 (1.000) | **0.8** (1.000) WebP lossless | 0.8 | 2.3 | 1424 ms |
| Photo cutout | photo (4096+ col) | 109.3 | 102.4 | 8.8 (0.989) | 41.4 (0.999) | **8.8** (0.989) WebP 80% | 10.9 | 6.0 | 1224 ms |
| Gradients | gradient (4096+ col) | 18.6 | 16.4 | 5.2 (0.996) | 12.0 (1.000) | **5.2** (0.996) WebP 80% | 6.1 | 4.1 | 1936 ms |
| Text-like | flat (1 col) | 2.5 | 2.3 | 2.0 (1.000) | 1.8 (1.000) | **1.8** (1.000) WebP lossless | 1.8 | 2.9 | 399 ms |

stdout | packages/app/test/bench.test.ts > benchmark > animations

**Moving pictures.** The source GIF is the picture saved as a GIF. "Auto" is what Compress picks when nothing is chosen by hand.

| Picture | Looks like | Source GIF | GIF 256 (SSIM) | APNG 256 (SSIM) | WebP 75 (SSIM) | WebP lossless | WebP near-lossless 60 (SSIM) | Auto → WebP (SSIM) | estimate vs actual (WebP 75) | Auto time |
|---|---|---|---|---|---|---|---|---|---|---|
| Animated flat | pixel | 21.0 | 11.1 (0.985) | 9.8 (0.985) | 29.3 (0.999) | 19.4 | 19.4 (1.000) | **8.4** (1.000) WebP lossless | 29.6 vs 29.3 | 1780 ms |
| Animated photographic | photo | 166.5 | 259.0 (0.992) | 175.0 (0.992) | 63.0 (0.991) | 360.3 | 318.0 (0.999) | **72.2** (0.990) WebP 85% (mixed) | 69.9 vs 63.0 | 9199 ms |

What the numbers say:

* **Flat art and pixel art:** lossless WebP (or an exact palette) is the smallest and loses nothing. Lossy WebP is *bigger* than lossless
  for pixel art and visibly worse (SSIM 0.952). That is why the app looks at the picture before choosing.
* **Photographs:** lossy WebP at the quality that was asked for is far smaller than anything lossless. Near-lossless 60 is about
  4 to 5 times bigger than lossy 80 here, so it is only worth it when the "nothing changes" look matters.
* **Gradients:** lossy WebP 80 is the smallest at SSIM 0.996. Near-lossless is 2 to 3 times bigger. The automatic choice keeps the
  quality that was asked for rather than trading it for size.
* **AVIF 80** was smaller than lossy WebP 80 for the photograph (6.0 against 8.8 KB), the gradient and the flat cartoon, but for flat, line and pixel art the lossless choice was still smaller than AVIF, and line art was three times bigger as AVIF. It is an extra, not the default.
* **Animations:** the auto choice cut the flat animation to 8.4 KB (the source GIF was 21 KB, WebP 75 was 29 KB) and the photographic one
  to about 72 KB (GIF 166 KB; lossy WebP 75 alone was 63 KB, but the automatic choice runs at 85, the default for a source that was not
  already WebP, so that row is not a like-for-like win).
* **The first estimate** was within 5% for flat, line, pixel and text pictures and for the flat animation, but 17 to 24% too high for the gradient and the photograph (the quick try is lossy at a low effort, and the slow setting saves more there), and 11% high for the photographic animation. It is shown as "about", and the real size replaces it.
* **Speed:** the slow, small libwebp settings (method 6) take about 30 times longer than the quick ones on a photographic animation, so
  the several candidate ways are tried quickly and only the winner is made again slowly. That took the photographic animation from 55 s
  to 9 s on the container.

## What is feasible where

| | Browser and PWA | Chrome and Firefox extension | Android app (Capacitor WebView) |
| --- | --- | --- | --- |
| libwebp WASM (WebP in and out) | Yes, in a worker | Yes (MV3 allows WebAssembly by default) | Yes |
| GIF, APNG, PNG writers (plain JavaScript) | Yes | Yes | Yes |
| Decoding an animated WebP | Yes, frame by frame ourselves. The browser's `ImageDecoder` has only [limited availability](https://developer.mozilla.org/en-US/docs/Web/API/ImageDecoder), so we do not rely on it | Yes | Yes |
| Off the main thread | Web Worker | Web Worker | Web Worker |
| VP9 video through WebCodecs (`VideoEncoder`) | Yes in Chrome and Edge, in a worker. Nothing to download. Tested in Chromium here | Same engine, same answer | Android's Chromium WebView has WebCodecs; **not tested** on a device here |
| ffmpeg.wasm for WebM | Possible but heavy (its WebAssembly core is large in our experience, and it is marked experimental in its [README](https://github.com/ffmpegwasm/ffmpeg.wasm); multi-thread needs cross-origin isolation) | Same, and larger extension | Same on a phone: slow and memory hungry |
| WebM through `MediaRecorder` | VP8/VP9 yes, but real-time only, so slow, no size control, no alpha | Same | Same |
| gifsicle / gifski WASM | Possible, adds a second toolchain | Same | Same |
| AVIF encoder (libavif, single thread) | Yes, in a worker, fetched on demand (3.5 MB) | Yes, bundled with the extension (adds 3.5 MB to it) | Yes, bundled in the app (adds 3.5 MB) |
| PNG optimiser (oxipng, single thread) | Yes, in a worker | Yes | Yes |
| Animated AVIF | The encoder here makes single pictures only, and a moving AVIF would need an ISO muxer written by us. Not included | Same | Same |

That is why Sticker Kit writes GIF, APNG and PNG itself and uses libwebp for WebP: two small WebAssembly files (the encoder is about
280 to 350 KB, the decoder about 130 KB) works the same on every target. Two more are loaded only when needed: the PNG optimiser (0.16 MB)
and the AVIF encoder (3.5 MB). The main app does not load either until a PNG is saved or an AVIF is asked for. **AV1 is not included.** Telegram's VP9 video stickers
are made with the browser's own encoder instead of shipping one (see below), so they cost the app no download at all.

## Video and Lottie stickers

**Telegram video (WebM).** Export for Telegram turns a GIF or animated WebP into a VP9 `.webm` with the long side exactly 512,
at most 3 s and 30 fps, no sound, aiming under 256 KB. VP9 has no alpha of its own, so the see-through channel is stored the
way ffmpeg's `yuva420p` and browsers do it: a second VP9 picture (the alpha as brightness) rides in every block, and the track
is flagged `AlphaMode=1`. The encoder is `VideoEncoder` from WebCodecs; the container is a small writer of our own
(`compress/webm.ts`). A size can't be asked of VP9, so the bitrate is searched (usually 2 or 3 tries), then the frame rate drops
(30, 24, 20, 15, 12) if even the lowest is too big. The file is checked by reading it back: codec, size, time, frame count,
sound, and whether every frame really carries its alpha picture. The test suite decodes a real file with ffmpeg's libvpx and
counts see-through pixels.

Who can make it (it is asked of the browser itself, so the answer is exact on each device):

| | Can make video stickers? |
| --- | --- |
| Chrome, Edge, Brave (desktop) and the web app in them | Yes. Tested in Chromium |
| Chrome extension | Yes (same engine). Not run as an installed extension here |
| Android app (Chromium WebView) | Expected yes. **Not tested on a device** |
| Firefox, Safari, Tauri on macOS or Linux | Depends on the browser having a VP9 `VideoEncoder`; where it hasn't, Export says "This browser can't make video stickers" and a Lottie sticker still goes as `.tgs` |

Opening a WebM sticker (import) uses `VideoDecoder` the same way, VP8 or VP9, with its alpha, and stores it as an animated WebP.

**Lottie.** `.json`, `.tgs` (gzipped JSON) and `.lottie` (a zip) are accepted by the importer, next to pictures. The animation is
drawn by lottie-web's light canvas build (no expression engine), loaded only when one is opened (about 200 KB, 55 KB gzipped),
and stored as an ordinary animated WebP, so the library, viewer, sharing and sync need nothing new. The Lottie file itself is
kept behind the sticker. Reading is bounded: 8 MB unpacked (the gzip is unpacked in small pieces and stopped at the ceiling),
60 levels of nesting, 1500 layers, 3600 frames, 4096 px, no more than 30 s drawn. Expressions are removed, and any picture that
isn't embedded in the file is dropped, so an animation can't make the app fetch an address.

**TGS.** Telegram's guide says an animated sticker must be 512 × 512, at most 3 s, 60 fps, looped, up to 64 KB, and must not use:
auto-bezier keys, expressions, masks, layer effects, images, solids, text, 3D layers, merge paths, star shapes, gradient strokes,
repeaters, time stretching, time remapping or auto-oriented layers. Sticker Kit reads the file for all of those it can see
(auto-bezier is not a flag in the file, so it can't be seen). A `.tgs` is written (`gzip -n -9`, no name or date, names and
bookkeeping dropped, numbers rounded to 3 places) only when nothing on that list is in the way and it ends up under 64 KB; a
different canvas is fitted onto 512 × 512 and anything past 3 s is cut. Telegram asks for 60 fps; an animation at another rate is
still written, with a warning. When it can't be a `.tgs`, Export falls back to video and says why.

## Video stickers with sound

**What WhatsApp does.** WhatsApp is rolling out sound stickers on Android and iOS. You make one inside WhatsApp: pick a video from
your gallery in the sticker keyboard, WhatsApp turns it into an animated sticker, and you choose its sound (the video's own, a
preset, a file or a voice note). Taps play it; it is muted until tapped ([WABetaInfo](https://wabetainfo.com/whatsapp-launches-sound-sticker-messages-on-android-and-ios/)).
An animated WebP cannot carry sound, so the sound lives in a video file (MP4 or WebM). WhatsApp has not published file limits for
this, so none are enforced here; keep clips short (community tools use 5 to 10 seconds).

**What Sticker Kit does.** MP4 and WebM files are accepted as video stickers, kept exactly as they are (no re-encoding on import) and
marked with a small speaker when they have sound. A WebM *without* sound still becomes an animated WebP as before (Telegram stickers);
a WebM *with* sound stays a video. On Android, a shared video with sound stays a video; one without (how chat apps send GIFs) is turned
into a GIF as before. Videos play on hover or tap, muted in the grid and with controls in the viewer. They are never decoded in bulk:
the grid shows one still frame, made with the browser's own player.

**The video editor** (Edit on a video sticker; `components/VideoEditor.tsx`, `video/edit.ts`):

| Tool | What it does |
| --- | --- |
| Sound | Keep, Remove, Replace or Mix a sound file in (MP3, M4A, WAV, OGG and what the browser can decode), with volume sliders from 0 to 200 %. Louder than 100 % goes through a soft limiter so it doesn't crackle. |
| Trim | Start here, End here; the kept part plays on a loop in the preview. |
| Size | Longest side (original, 720, 512, 384, 256 px), quality (Keep, High, Balanced, Small) and, where the device can write both, MP4 or WebM. "Check size" makes the real result so the size and the picture are shown before saving. |

Everything runs on the device with WebCodecs through [mediabunny](https://mediabunny.dev) (MPL-2.0), a lazy chunk of about 770 KB that
is only loaded when a video is opened for editing. When only the sound, the trim or nothing about the picture changes, the video
packets are copied across untouched, so the picture is not degraded and saving is quick. MP4 output is H.264 and AAC; WebM is VP9 and
Opus. If a device cannot encode MP4 it writes WebM instead (Chrome and Edge on desktop and Android WebView can; Firefox and Safari
editing is limited by what their WebCodecs can encode). The edit is stored with the sticker and the original is kept, like other edits;
a sound that was added is not stored, so reopening the edit starts without it.

Video stickers are left out of Export for…, Make smaller and the WhatsApp still-pack builder, which only understand pictures. The
file itself can be saved or shared from the viewer. Camera, location and date details inside a video are blanked on import and on every send (see docs/PRIVACY.md).

## Plain-language advice

1. **Pick the format the place wants first**, then squeeze. WhatsApp: animated WebP. Discord stickers: APNG. Slack and Slides: GIF.
2. **Make it small on screen.** Almost every chat shows stickers at 128 to 256 px. A 512 px file shown at 160 px is paying for pixels nobody sees.
3. **Flat artwork: lossless WebP or a palette.** **Photos and video: lossy WebP at 70 to 85.**
4. **Fewer frames beat fewer colours.** 12 to 15 fps looks fine for a sticker. Going from 30 to 15 halves the file.
5. **Keep the background still** if you can. Only the part that moves is stored.
6. **Trim the loop.** Cut dead frames at the start and end, and make the last frame lead into the first.
7. **Keep the original.** Sticker Kit always keeps it behind an edit, so you can squeeze again later from the best copy, never from an already squeezed one.

## Presets in Make smaller, and Export for…

Both read the profile file, so they always match the table above. **Make smaller** aims for a file size and may let a picture
end up a little smaller than the platform's exact size if that is what it takes. **Export for…** is strict: where a platform
wants an exact size (WhatsApp, Discord, iMessage, Telegram) the picture is never shrunk below it, the play time is cut to the
platform's limit, frames a second and frame count are capped, and the loop count is set (forever for Signal and GIPHY, twice for LINE).
Then the result is checked. A file that already passes is left exactly as it is. The moving format is picked for you (WhatsApp
WebP, Signal and LINE APNG, Discord APNG or GIF, Slack and X GIF). Telegram's moving stickers are video (WebM) or, for a sticker
made from a Lottie animation, a vector `.tgs`. Where this device can't make video, Export says so instead of guessing.

## Pack bundles

Export for… can make a **pack** instead of loose files (on by default from a collection or with more than one sticker). Open a
collection's menu or the Share collections dialog and choose **Export for apps…**, pick platforms, and save one ZIP:

```
manifest.json        canonical description (schema_version 1): id, version, title, author, license (SPDX), language,
                     stickers[] with id, title, description, tags, emoji, animated, duration_ms, source, poster, exports{platform: path}
license.txt          who made each sticker and under what terms, as entered
README.txt           how to import on each platform
master/  posters/    the stickers as stored (so the ZIP imports again) and a first-frame PNG of each
whatsapp/            tray.png (96 × 96) and contents.json; still and moving packs apart, up to 30 each, evenly split
signal/              pack.json (title, author, cover, one emoji each); up to 200 per pack
telegram/            stickers.json (emoji list each); up to 120 per pack
<other platform>/    the files, plus HOW-TO-IMPORT.txt
```

Sticker Kit makes import-ready files only. It does not push to any platform (that needs an account or a bot). `signal/pack.json`
and `telegram/stickers.json` are helper files for the steps in `HOW-TO-IMPORT.txt`, not official formats. Before it starts the
sheet shows a short checklist: packs and counts per platform, packs too small, missing emoji, no licence, no author. The pack limits
are in `profiles.json` under `pack`.

Per-sticker info (emoji up to three, description, author, licence from CC0, CC BY, CC BY-SA, CC BY-NC, all rights reserved or not
sure, source) is edited under Details in the viewer. The name is the title. It is searched, backed up and synced; older devices
keep syncing (the protocol did not change) and simply ignore what they don't know.

Importing the ZIP (or any ZIP with our `manifest.json`) brings back stickers, tags, collections and that info; a sticker you already
have only gains what it lacked. A plain ZIP of images still imports as before, one collection per folder.

## Polish, accessibility and safe uploads

**Large libraries.** The grid only holds pictures for stickers near the screen, drops them again when they scroll away, and keeps
a bounded memory of recent ones (about 600 thumbnails or 24 MB; at most 12 full files, 32 MB). Moving stickers rest on their first
frame (the thumbnail). Pointing at or focusing one plays it. On the GIFs page, **Live** plays only what is on screen, at most 8 at a
time, and nothing while the tab or app is hidden. Measured on 1,000 generated stickers (700 PNG, 300 GIF), scrolling the whole
library: decoded pictures held 460 → 36; with Live on and the list scrolled, full GIF files held 300 → 9.

**Motion.** `prefers-reduced-motion`, or **Reduce motion** under More, Appearance and privacy, keeps every moving sticker on its
first frame (the viewer shows a Play button) and turns off interface animation.

**Reading and moving about.** Each sticker is announced by its name and its description (the Details field). Arrow keys, Home and
End move between stickers; Tab stops at one sticker, not all of them. Focus has a ring on every theme. On touch screens, buttons,
chips and swatches are at least 44 px. Contrast for every theme and accent is tested (text 7:1 on ink, 4.5:1 on the rest).

**Flashing.** Moving pictures are checked on import and in Export for the general-flash rule: a brightness swing of a tenth or more,
down and up, more than three times in any second. It uses the average brightness of the whole picture, so it can miss a flash in
one corner and can flag a hard pulse; it is a warning, never a block. Red flashes are not checked. Pictures that can't be taken
apart here (APNG) aren't checked.

**Export checks beyond the platform rules** (warnings on the row): a first frame that is nearly empty (that is the preview people
see), and an end that doesn't lead into the start (it will jump when it loops).

**Editors.** The eye button shows the picture as it is now on light, dark and coloured backgrounds, at 128 and 64 px.

**What we refuse and what we remove.** Files are identified by their bytes, never their name. Skipped, with a reason, and never a
crash: anything that isn't a complete PNG, JPEG, GIF or WebP, or an SVG that passes the cleaning described under Phase 6 below (HTML is never accepted), more than 16,384 px on a side, over 64 million pixels in a frame, over 1,500 frames, more than 1 GiB once decoded,
over 25 MB, and a ZIP with more than 5,000 files or over 500 MB inside (backups 50,000 and 2 GB). ZIP sizes are checked as it is
read. WebM video and Lottie have their own limits (`lottie/lottie.ts`, `compress/vp9.ts`); Lottie's outside links are cut. Camera,
location, text, editing history and thumbnails are always taken out of pictures and videos on import and when sending or
exporting; there is no option to keep them. What stays and what is added is in docs/PRIVACY.md. Sticker Kit's own sync keeps files byte for byte so both devices agree.

## Phase 6: cutouts, SVG and JPEG XL

**Cutout (background removal).** The Cutout tool in the editor already existed; Phase 6 re-checked it against the brief and kept it.
Everything runs on the device through ONNX Runtime Web (MIT, WASM, one thread, loaded only when Subject is first used). Nothing is
uploaded. Models, all permissive: U²-Net-P "Fast" (Apache-2.0, 4.7 MB, ships in the app), Silueta "Balanced" (MIT, 44 MB), IS-Net
"Detailed" and "Drawing" (Apache-2.0, 46 and 44 MB, 8-bit quantised). The big ones are downloaded on first choice, the button says
the size ("Download 44 MB and find") and the file is kept in the browser's cache, so later runs work offline. RMBG-1.4 (non-commercial)
and imgly's package (AGPL) were rejected on licence. Refining: Edges, Colour and Brush (erase / bring back) methods, Trim edge,
Soften, Undo, Start over; the Outline tool adds a sticker border. Measured with the real app in headless Chromium at phone size on a
1600 × 1200 photo (`e2e/cutout_speed.py`; the "slow" column slows this machine's CPU 4×, a rough mid-range phone, not a real phone):

| Model | This machine | CPU 4× slower |
| --- | --- | --- |
| Fast | 1.5 s | 6.4 s |
| Balanced | 6.2 s | 26 s |
| Detailed | 20 s | 44 s |

The first run of a downloaded model adds the download. Not tested on a real phone. The model runs on the page's main thread through
the WASM runtime, so the screen waits for the busy button, which shows progress text, not a bar.

**SVG.** Added, because it is safe when done in two layers (`svg/svg.ts`). First the text is rebuilt from an allow-list of drawing
elements and attributes: scripts, `foreignObject`, event handlers, links outside the drawing (only `#id` and small inline PNG, JPEG,
GIF or WebP pictures survive), style rules that fetch anything, DOCTYPE, entities, CDATA and processing instructions are removed or
the file is refused. Then the clean copy is drawn through an image element (browsers run no script and load nothing from outside in
that mode) onto a canvas and stored as a transparent PNG. The SVG is never placed in the page. Limits: 2 MB, 20,000 elements. The size
is chosen under Appearance and privacy → SVG drawings (512, 1024 default, 2048 px on the longest side). The SVG itself is **not**
kept: nothing in the app (not even Telegram, which wants a 512 px raster for stills) would use it, and keeping a second copy of every
drawing costs space; to re-draw at another size, add the SVG again. `e2e/phase6.py` adds a hostile SVG and checks that no script runs
and nothing is requested from outside.

**JPEG XL: not shipped.** It has the best photo compression of the lot, and browser support is arriving in 2026 (Safari has had it
for years, Chrome has announced shipping it, Firefox has announced intent). But none of the sticker platforms accept it (WhatsApp,
Telegram, Signal, Discord, Slack all want PNG, WebP, GIF or APNG), so a JPEG XL sticker would always have to be converted back before
sharing. A WASM encoder would add several hundred KB to a lazy chunk for a file nobody can send. Revisit if a messaging platform
accepts it.

## Where it lives in the code

* Packs: `packs/build.ts` (the bundle), `packs/check.ts` (the checklist), `packs/guide.ts` (import steps), `packs/pictures.ts`; core has `meta.ts` (fields, licences, cleaning) and `pack.ts` (manifest reading and import).

* Video and Lottie: `compress/webm.ts` (WebM reader and writer), `compress/vp9.ts` (WebCodecs encode and decode), `shrink/webm.ts` (the size search), `lottie/lottie.ts` (safe reading), `lottie/tgs.ts` (the Telegram checks and the writer), `lottie/render.ts` (drawing), `importSpecial.ts` (the importer).
* `packages/app/src/compress/` has the encoders (`gifout.ts`, `png.ts`, `webpout.ts`, `webp.ts` for the container, `palette.ts`), the frame tools (`frames.ts`), the size search (`encode.ts`, `still.ts`), what a picture is made of (`analyze.ts`), the quality score (`measure.ts`, `verify.ts`), the lazy codecs (`avifCodec.ts`, `pngOptimize.ts`, `webpCodec.ts`), which file to squeeze from (`master.ts`) and the worker (`worker.ts`, `client.ts`).
* The editors' Compress tab is `components/CompressPanel.tsx`. Bulk is `components/ShrinkSheet.tsx` with `shrink/`.
* Platform limits are in `platforms/profiles.json` (typed by `platforms/profiles.ts`). `shrink/presets.ts` derives Make smaller's presets from it.
* The checker is `platforms/validate.ts` (reads headers with `platforms/probe.ts`). Making a file for a platform is `platforms/export.ts`; its screen is `components/ExportSheet.tsx`. Play-time, frame-rate, frame-count and loop limits are in `shrink/limits.ts`.
* Safety: core `safety.ts` (limits, frame count) and `strip.ts` (metadata); `settings.ts` for the motion and details choices. Speed: `thumbCache.ts`, `hooks.ts` (`useNear`, `usePlaySlot`), `components/Tile.tsx`. Checks: `flash.ts`, `compress/qa.ts` (in a worker via `qaClient.ts`). Keys: `gridKeys.ts`. Preview: `components/BackgroundPreview.tsx`.
* SVG import: `svg/svg.ts` (cleaning, sizing, drawing), wired in `importSpecial.ts`; size choice in `settings.ts`. Cutout: `cutout/` (`ai.ts`, `models.ts`, `mask.ts`, `draw.ts`) and the Cutout tool in `components/Editor.tsx`.

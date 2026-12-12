# Privacy: what is removed and what is added

Sticker Kit never keeps or sends hidden details from a picture or video. This page says exactly what is removed, where, and
the only things that are ever written back in. Code: `packages/core/src/strip.ts`, `strip-video.ts`, `embed.ts`.
Tests with files that carry GPS, EXIF, XMP and comments: `packages/core/test/privacy.test.ts`.

## Removed, always (no setting turns this off)

Each format has an allow list of what it needs to look right. Anything not on it goes, including blocks nobody has heard of.
The pixels, frames and sound are never changed.

| Format | Removed | Kept |
| --- | --- | --- |
| JPEG | EXIF (GPS, camera, time, maker notes, thumbnail), XMP, comments, Photoshop/IPTC blocks, MPF and other vendor blocks, JFIF thumbnail, any data after the end of the picture | Colour profile, Adobe colour flag, JFIF header (without thumbnail), which way up the picture goes (a tiny block saying only that) |
| PNG / APNG | text (tEXt, zTXt, iTXt incl. XMP), EXIF, modified time, content-credential and vendor chunks, data after the end | Colour (gamma, profile, sRGB), size, transparency, background, animation chunks |
| GIF | comments, plain-text blocks, every application block except looping (this removes XMP), data after the end | Frames, timing, transparency, loop count |
| WebP / animated WebP | EXIF, XMP, any unknown chunk, data after the end; the header stops saying they exist | Picture, alpha, animation, colour profile |
| MP4 | user-data and metadata boxes (GPS `©xyz`, Apple keys/ilst, XMP, uuid), location/subtitle/timecode tracks and their data, created and modified times | Picture, sound, timing. Removed parts are blanked in place so the file is the same size |
| WebM | Title, muxing app, writing app, date, segment ids, Tags, Attachments, Chapters, track names (voided in place) | Picture, sound, timing |
| Lottie / TGS | author, description, keywords, theme colour, generator | The drawing |
| SVG | never accepted as a file; drawings are redrawn as pictures | |

Not touched: text that an encoder wrote inside the compressed video stream itself (for example an encoder version string).
It holds no location, time or person.

### Where it happens

* **On import** (`Library.add`), before anything is stored or its hash is made. Thumbnails are drawn from the cleaned file.
* **Originals** kept behind an edit (`attachSource`) and Lottie sources (`attachVector`) are cleaned when attached.
* **On every way out**: share, copy, export for platforms, pack bundles, quick send (`outgoing()` in `settings.ts`), and
  backups and shared collection files (`exportBackup`, which also cleans older stickers saved before this was always on).
* **Sync between your own devices** moves files byte for byte (the file's hash must match). New files are already clean.
  A sticker saved by an old version with details kept stays as it was on your devices until it is shared or exported,
  which cleans it. Pictures you edit in the app are redrawn and carry no details.

## Added, only if you choose

Stickers can describe themselves with fields **you** type: name, description (alt text), tags, up to three emoji, creator,
licence, source link. Edit one in the sticker details, or many at once with the tag button when selecting stickers.

* They are stored in your library and written into pack manifests (`manifest.json`) when you export a pack.
* They are written **inside the file** (as standard XMP: `dc:title`, `dc:description`, `dc:subject`, `dc:creator`,
  `xmpRights:UsageTerms`, `dc:source`) only when **Appearance and privacy → Write my tags into shared files** is on.
  It is off by default. Works for PNG, JPEG and WebP. GIF and video files are not changed; their details travel in the pack
  manifest. Only fields you set appear, and nothing else: no dates, device, app name, location or ids.

Alt text, tags and your creator name can still be personal, so that switch is yours to turn on.

## Extension point for provenance

The journey and achievements work may want coarse, opt-in origin information on a sticker (for example a country, never
coordinates, and never a per-person id). The one place to add it is `xmp()` in `embed.ts` (a new namespace block fed from an
explicit field) and a matching field in `meta.ts` (`META_KEYS`, `cleanMeta`, backup manifest). It must stay opt-in, must pass
through `cleanMeta` on the way in, and must never contain precise location, device, account or contact details. Add a test
beside the ones in `privacy.test.ts` and update this page.

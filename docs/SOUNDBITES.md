# Soundbites

The fourth category (after Stickers, Animations and Emoticons): short sounds kept in collections, played from pads like a soundboard.

- **What is stored.** A soundbite is an ordinary library item whose file is sound only: M4A (AAC), WebM (Opus) or WAV. `mime` is `audio/mp4`, `audio/webm` or `audio/wav`; width and height are 0; `hasAudio` is true and `durationMs` is set. `categoryOf` returns `soundbites`. Everything else (collections, tags, favourites, search, backup, sync, packs-as-ZIP) works unchanged because it is the same record.
- **Getting sound in** (`packages/app/src/sound/add.ts`, `codec.ts`): a sound file (MP3, M4A, WAV, OGG, FLAC, anything the browser decodes), the soundtrack of a video (mediabunny), or a microphone recording (`record.ts`). Short WAV/M4A/WebM is kept byte for byte; the rest is decoded and written as M4A (WebM, then WAV, where the device can't write AAC).
- **Editing** (`components/SoundEditor.tsx`, maths in `sound/process.ts`): trim with a waveform and two handles (with "Trim silence"), volume to 300 % with a soft limiter, normalise, fades, speed 0.5 to 2 times, backwards, one channel, and format and quality with a real before/after size and a before/after listen. The edit is kept as `recipe: { kind: 'sound', edit }` and the untouched original as `source`, like video.
- **Playing** (`sound/player.ts`): one at a time. Tapping a pad plays it, tapping it again stops it; the small button on a pad opens details.
- **Pad picture** (`sound/wave.ts`): the grid thumbnail is drawn from the sound's own shape on a colour taken from its bytes.
- **Sharing**: `convertFor` sends the file as it is. Not offered for soundbites: Export for apps, WhatsApp packs, Smart tags, Outline, Make smaller.
- Limits: 5 minutes (`MAX_SOUND_MS`), 25 MB.
- Test: `pnpm build:web && python3 e2e/soundbites.py`.

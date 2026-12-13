# Pack opening

When stickers arrive from someone (a sync, a direct receive, or a pack ZIP added in the app), they open as a
full-screen pack: swipe it open in any direction (or tap), then see the cards three at a time and swipe each handful away in any direction (Next/Finish buttons and arrow keys too). The summary lists new stickers and, separately, ones already in the library that were merged instead of copied. Skip and Escape always work.

- **Where:** `packages/app/src/packs/opening.ts` (rarity, ordering, event), `packs/feel.ts` (haptics, sound),
  `components/PackOpening.tsx` (screen, loaded on first use as its own chunk).
- **Rarity** is fixed by the sticker, never random at opening: moving +2, sound +1, edited +1, author or emoji +1, and
  a bit of luck from the first byte of its hash. Score 2 uncommon, 3 rare, 4 epic, 6 legendary. No purchases anywhere.
- **Big packs** turn over the best 12 cards; the summary shows up to 24 pictures.
- **Settings** (Appearance, "Opening new packs"): open as a pack or just add, and sound (off by default). Reduce motion
  (or the device's own setting) shows the same cards with no tearing, flipping or sparks. Haptics use Capacitor's
  Haptics plugin if the Android app has it, else `navigator.vibrate`.
- **Sender preview:** in "Send directly", "Preview how it opens for them" shows it without adding or announcing anything.
- **Event** `stickerkit:pack-opened` on `window` (a `CustomEvent`), sent once when a person turns the last card, skips,
  or closes, or straight away with `shown: false` when pack opening is turned off. `detail`:
  `{ source: 'sync' | 'send' | 'bundle', stickers, animated, best, ids, shown }`. Listen with
  `onPackOpened(handler)` from `packs/opening.ts`. Sync and receive pass only stickers the device had never seen
  (`SyncReport.added`), so repeating a sync announces nothing.
- Receiving is unchanged underneath: hash checks and imports run first, the pack is shown from what was stored.


## Duplicates
Same bytes means same sticker (content hash). Pack ZIPs, backups and direct imports go through `Library.add`, which reuses the existing sticker and only adds it to the extra collection. Sync folds same-hash twins (`SyncReport.existing`), joining tags, trail (`mergeJourney`), favourite and collections. Those ids reach the opening as `Pack.owned` and show in the summary as already owned.

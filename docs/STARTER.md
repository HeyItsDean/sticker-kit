# Starter pack

A gift from Sticker Kit: a small set of original stickers, emoticons and animations (a little purple blob and friends), drawn in code in `packages/app/src/starter/art.ts`. Everything is original and released as CC0; each item carries the author "Sticker Kit".

- **Welcome pack**: handed over the first time the app opens, or after updating to a version that has it. It opens with the normal pack opening and lands in three collections, since a collection holds one kind: *Starter stickers*, *Starter emoticons*, *Starter animations*.
- **Unlocks**: earning a badge (`journey/achievements.ts`) adds its items and opens them as a pack. The list, and which badge unlocks what, is `starter/catalog.ts`. Opening a starter pack does not count towards the "packs opened" badges.
- **Reset**: More → *Reopen the starter pack* forgets what was handed over and offers everything earned again. Pictures still in the library are merged (same picture, same item), never copied; ones that were deleted come back.
- What was handed over is remembered on the device in `localStorage` (`sticker-kit.starter`).
- Adding an item: draw it in `starterSvg`, add it to `STARTER_ITEMS`, keep its id forever.

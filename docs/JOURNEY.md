# Journey: trails, globe and badges

The **Journey** tab shows a globe of where your stickers have been, and badges for making, sharing and collecting.
It is opt-in, country-level, and everything is worked out on the device. Nothing is sent to a server, and no map tiles or
other requests are made.

## What a hop is (journey format version 1)

A sticker may carry `journey`: a list of **hops**, at most 40 (the origin and the latest are kept when it is longer).

```json
{ "id": "a41f09c2e7b3", "kind": "shared", "day": 20799, "place": "CA" }
```

| field | meaning |
| --- | --- |
| `id` | 12 random hex characters, made fresh for every hop. Only used to tell a hop already held from a new one. Two hops of one person can't be linked. |
| `kind` | `made` (where it started), `shared` (sent from here), `received` (arrived here) |
| `day` | whole days since 1970-01-01 UTC. No time of day |
| `place` | two-letter country code (ISO 3166-1 alpha-2) |

Never in a hop: coordinates, city, time of day, names, device or account ids, anything stable across hops.
Anything else in a hop from outside is dropped (`cleanJourney`, `packages/core/src/journey.ts`).

## Where it lives and where it does not

- **Lives in:** the library record (`Sticker.journey`, database version 4), Sticker Kit backups and one-time shares
  (`stickerkit.json`, per sticker, `journey`; the manifest `version` stays 2, older apps ignore it), and device sync
  (trails are joined hop by hop).
- **Never in:** picture or video files (no EXIF/XMP/PNG text), pack bundles made for other apps (`manifest.json`
  packs, WhatsApp/Telegram/Signal exports), or the share buttons. Those paths only read file bytes and the metadata
  fields in `meta.ts`.
- A collection has no trail of its own; it is the joined trails of its stickers.

## Choices the person has

Kept on this device only (`localStorage`, `sticker-kit.journey`):

- **Off by default.** Turning it on needs a country, picked from a list or from "Use my location once". The location
  is read once, turned into a country and thrown away; the numbers are never stored.
- **Off for a collection.** Nothing is added to it and no trail leaves with it when it is sent.
- **Off globally.** Nothing is recorded, nothing is sent, and trails that arrive are ignored.
- **Clear my hops.** The ids of hops this person made are remembered locally, so they can all be removed from the
  library. Copies already given to other people keep what they were given.
- The privacy sheet shows exactly what a hop holds.

## How a trail grows

- A sticker added while journeys are on starts with a `made` hop in your country.
- Sending collections (Bluetooth / link) adds a `shared` hop to the stickers sent, then sends the trail.
- Receiving adds a `received` hop to each *new* sticker. Stickers already in the library only join trails.

## Badges

Computed locally from the library and a few counters (`achievements.ts`): collected, made, shared, received,
packs opened, countries, longest trail, packs shared. Counting does not need journeys to be on, and nothing about it is
shared. A new badge shows a toast and a short pop animation (none with reduced motion).

## Events

`journey/events.ts` is a tiny bus: `added`, `made`, `shared`, `received`, `pack-opened`. Other parts of the app can
announce without importing it:

```js
window.dispatchEvent(new CustomEvent('stickerkit:pack-opened', { detail: { count: 1 } }));
```

## Map data

`packages/app/src/journey/world.json` is Natural Earth 1:110m admin-0 countries (public domain,
naturalearthdata.com), packed by `scripts/build-world.mjs` (52 KB, 13 KB gzipped, loaded only when the tab opens).
Places too small for that scale (Singapore, Malta, Monaco and so on) have no outline but can be picked and get a pin.
Because the map is coarse, a position very near a border can resolve to the neighbouring country.

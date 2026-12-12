# Icons and logos

## Interface icons

`packages/app/src/components/Icon.tsx` holds StickerKit's own line icons (24 px grid, 2 px stroke). They are original to this project and MIT licensed with the rest of the code.

## Share button logos

The icon-only share buttons in a sticker's details use one filled glyph per platform, in `packages/app/src/brandIcons.ts`.

| Button | Source | Licence |
| --- | --- | --- |
| WhatsApp, Telegram, Signal, Discord, iMessage, LINE, X | [Simple Icons](https://simpleicons.org) v16.40.0 (`whatsapp`, `telegram`, `signal`, `discord`, `imessage`, `line`, `x`) | CC0 1.0 (public domain), copied as plain path data, no dependency |
| Slack | Drawn for StickerKit: a plain hash mark. Simple Icons no longer ships Slack's logo, so this is not Slack's logo. | MIT, like the rest of the code |

CC0 asks for no credit; it is given here anyway. The logos themselves are trademarks of their owners. They appear only to name the app a button sends to, in one plain colour, and do not suggest any endorsement.

To add a platform: add its path (24 px grid, single `d`) to `BRAND_PATHS`, keep the id the same as the platform's id in `platforms/profiles.ts`, and add a row above. A button with no glyph falls back to the platform's first letter.

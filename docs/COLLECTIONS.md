# Categories and collections (v0.28.0)

- Three categories: Stickers, GIFs, Emoticons. A collection has a `kind` (`Collection.kind`); the sidebar and the phone's middle tab open a category's collections.
- Nothing lives outside a collection. `Library.ensureHomes()` puts anything homeless into "My stickers", "My GIFs" or "My emoticons", and gives older collections a kind from what they hold. It runs at start, after sync, on `add()` (unless `skipHome`), and when removing from or deleting a collection.
- Adding: the Add button first asks which collection (the open collection is the default and is not asked). Drops, pastes and files from other apps ask too; ZIPs file themselves.
- Emoticons are stickers with a `text` field plus a PNG drawn from it (`emoticon.ts`), so grids, sync and backups work unchanged. Tapping one copies the text. Backups carry `text` and collection `kind`.
- Bottom bar: Recent (by `usedAt`), Favourites, category switcher, Globe, More.

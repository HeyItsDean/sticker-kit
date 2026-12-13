# Categories and collections (v0.28.0)

- Three categories: Stickers, GIFs, Emoticons. A collection has a `kind` (`Collection.kind`); the sidebar and the phone's middle tab open a category's collections.
- Nothing lives outside a collection. `Library.ensureHomes()` puts anything homeless into "My stickers", "My GIFs" or "My emoticons", and gives older collections a kind from what they hold. It runs at start, after sync, on `add()` (unless `skipHome`), and when removing from or deleting a collection.
- Adding (v0.32.0): the + button asks "What do you want to add?" (Sticker, Animation, Emoticon), then which collection, shown as the same folder tiles as the collections page (`AddTargetSheet`); one tap files it, and a new collection can be named there. Inside an open collection nothing is asked and the collection's kind is used. Drops, pastes and files from other apps skip the kind step (it is known from the screen or the file) and show the same folder tiles; ZIPs file themselves.
- Emoticons are stickers with a `text` field plus a PNG drawn from it (`emoticon.ts`), so grids, sync and backups work unchanged. Tapping one copies the text. Backups carry `text` and collection `kind`.
- Bottom bar: Recent (by `usedAt`), Favourites, category switcher, Globe, More.

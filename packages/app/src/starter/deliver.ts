// Hands the starter pack to the library: draws what is due, files it in the starter collections, and returns it as a
// pack to open. Pictures already in the library are merged (same picture, same item), never copied.
import type { Library, Sticker } from '@stickerkit/core';
import { buildPack, type Pack } from '../packs/opening';
import { renderStarter } from './art';
import { dueItems, STARTER_COLLECTION, STARTER_CREATOR, STARTER_LICENSE, STARTER_TAG, type StarterItem } from './catalog';
import { getStarter, setStarter } from './state';

let busy = false;

async function addItem(lib: Library, item: StarterItem): Promise<string | undefined> {
  const { bytes, ext } = await renderStarter(item);
  const collection = await lib.createCollection(STARTER_COLLECTION[item.kind], item.kind);
  if (item.kind === 'emoticons') return lib.addEmoticon(item.text ?? item.name, bytes, collection.id);
  const report = await lib.add([{ name: item.name + '.' + ext, bytes }], { collectionId: collection.id, tags: [STARTER_TAG], skipHome: true });
  return report.added[0] ?? report.existing[0];
}

/**
 * Adds whatever is due (the welcome pack the first time, then anything newly unlocked by `earned` badges) and returns
 * it as a pack, or null when there is nothing new. Safe to call often; only one run goes at a time.
 */
export async function deliverStarter(lib: Library, earned: Iterable<string>): Promise<Pack | null> {
  if (busy) return null;
  busy = true;
  try {
    const state = getStarter();
    const due = dueItems(state.delivered, earned);
    if (!due.length) return null;
    const started = Date.now() - 1000;
    const fresh: Sticker[] = [];
    const owned: Sticker[] = [];
    const done: string[] = [];
    for (const item of due) {
      try {
        const id = await addItem(lib, item);
        const sticker = id ? await lib.db.stickers.get(id) : undefined;
        if (!sticker) continue;
        done.push(item.id);
        if (sticker.createdAt >= started) {
          await lib.describeMany([sticker.id], { author: STARTER_CREATOR, license: STARTER_LICENSE, emoji: [item.emoji], alt: item.name });
          fresh.push((await lib.db.stickers.get(sticker.id)) ?? sticker);
        } else owned.push(sticker);
      } catch {
        // One picture that cannot be drawn must not hold up the rest; it is offered again next time.
      }
    }
    setStarter({ delivered: [...new Set([...state.delivered, ...done])] });
    return fresh.length || owned.length ? buildPack(fresh, 'starter', owned) : null;
  } finally {
    busy = false;
  }
}

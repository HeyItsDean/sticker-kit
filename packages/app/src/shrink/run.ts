// Running the engine for a list of stickers, and putting the results into the library.

import { inspectMedia, type Library, type Recipe, type Sticker, type Undo } from '@stickerkit/core';
import { masterOf } from '../compress/master';
import { shrink, type Choices, type Outcome } from './engine';
import { movingFormatFor, type MovingFormat, type MovingRule, type Target } from './presets';

/** One sticker's result. `outcome.bytes` is held in memory until the person applies it. */
export interface Item {
  sticker: Sticker;
  outcome: Outcome | null;
  error?: string;
}

export interface Runner {
  run(bytes: Uint8Array, animated: boolean, target: Target, choices: Choices): Promise<Outcome>;
  stop(): void;
}

/**
 * One background worker, started when needed. If workers aren't available (or fail to start), the same work runs
 * on the main thread in small steps that give the screen a turn between them.
 */
export function makeRunner(): Runner {
  let worker: Worker | null = null;
  let broken = typeof Worker === 'undefined';
  let stopped = false;
  let reject: ((error: Error) => void) | null = null;

  const start = (): Worker | null => {
    if (broken) return null;
    if (worker) return worker;
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      return worker;
    } catch {
      broken = true;
      return null;
    }
  };

  return {
    async run(bytes, animated, target, choices) {
      if (stopped) throw new Error('Stopped');
      const w = start();
      if (w) {
        try {
          return await new Promise<Outcome>((resolve, fail) => {
            reject = fail;
            w.onmessage = (event: MessageEvent<{ result?: Outcome; error?: string }>) => {
              reject = null;
              if (event.data.result) resolve(event.data.result);
              else fail(new Error(event.data.error ?? 'Failed'));
            };
            w.onerror = () => {
              broken = true;
              worker = null;
              reject = null;
              fail(new Error('WORKER'));
            };
            w.postMessage({ id: 0, bytes: new Uint8Array(bytes), animated, target, choices });
          });
        } catch (error) {
          if ((error as Error).message !== 'WORKER') throw error;
          // The worker couldn't run here: do this one, and the rest, on the main thread.
        }
      }
      return shrink(bytes, animated, target, choices, { stopped: () => stopped });
    },
    stop() {
      stopped = true;
      worker?.terminate();
      worker = null;
      reject?.(new Error('Stopped'));
    },
  };
}

export interface Settings {
  /** For still pictures. */
  target: Target;
  /** For moving pictures, when the platform has rules of its own for them. */
  moving?: MovingRule;
  /** A format chosen by hand for moving pictures. It wins over the platform's. */
  movingFormat?: MovingFormat;
  choices: Choices;
}

/** The moving format a sticker is stored as now. */
export const ownMovingFormat = (mime: string): MovingFormat | null => (mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : mime === 'image/png' ? 'apng' : null);

/** Works through the stickers one by one, reporting each as it finishes. Stopping keeps what is already done. */
export async function shrinkAll(
  lib: Library,
  stickers: Sticker[],
  settings: Settings,
  runner: Runner,
  onItem: (index: number, item: Item) => void,
): Promise<void> {
  for (const [index, sticker] of stickers.entries()) {
    try {
      // Always squeezed from the best file there is (the untouched original when the sticker was only ever compressed).
      const file = await masterOf(lib, sticker);
      if (!file) throw new Error('Not in your library any more');
      const animated = file.animated || sticker.animated;
      const rule = animated ? settings.moving : undefined;
      const format = settings.movingFormat ?? (rule ? movingFormatFor(rule, ownMovingFormat(inspectMedia(file.bytes)?.mime ?? sticker.mime)) : undefined);
      const choices = format ? { ...settings.choices, moving: { ...settings.choices.moving, format } } : settings.choices;
      const outcome = await runner.run(file.bytes, animated, rule?.target ?? settings.target, choices);
      onItem(index, { sticker, outcome });
    } catch (error) {
      if ((error as Error).message === 'Stopped') return;
      onItem(index, { sticker, outcome: null, error: (error as Error).message });
    }
  }
}

export interface ApplyReport {
  changed: number;
  undo: Undo;
}

/**
 * Puts the chosen results into the library. 'replace' swaps each sticker's picture (its previous picture is kept
 * behind it and the whole batch can be undone); 'copy' adds a smaller copy next to it and leaves the original alone.
 */
export async function applyResults(lib: Library, items: Item[], mode: 'replace' | 'copy', convert = false): Promise<ApplyReport> {
  const undos: Undo[] = [];
  let changed = 0;
  for (const { sticker, outcome } of items) {
    if (!outcome?.bytes) continue;
    const bytes = outcome.bytes;
    if (mode === 'replace') {
      const current = await lib.db.stickers.get(sticker.id);
      const recipe: Recipe = current?.recipe ?? { kind: sticker.animated ? 'gif' : 'picture', edit: {} };
      undos.push(await lib.applyEdit(sticker.id, { bytes, recipe }));
    } else {
      const label = convert ? { 'image/gif': 'GIF', 'image/webp': 'WebP', 'image/png': 'APNG', 'image/jpeg': 'JPEG' }[outcome.mime ?? 'image/gif'] : 'small';
      const report = await lib.add([{ name: `${sticker.name} (${label})`, bytes }], { tags: sticker.tags, skipHome: true });
      const id = report.added[0] ?? report.existing[0];
      if (!id) continue;
      for (const collectionId of await lib.collectionsOf(sticker.id)) await lib.addToCollection(collectionId, [id]);
      await lib.ensureHomes([id]);
      if (report.added[0]) undos.push(async () => void (await lib.remove([id])));
    }
    changed++;
  }
  return {
    changed,
    undo: async () => {
      for (const undo of undos.reverse()) await undo();
    },
  };
}

// The two long jobs, kept outside any screen so closing the sheet does not stop them: downloading models, and
// tagging the library. Screens read `getJobs()` and call the actions.

import { useSyncExternalStore } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { MODELS, type ModelId } from './registry';
import { DownloadCancelled, downloadModel, isInstalled, needsUpdate } from './store';
import { tagAll, untagged, type Progress } from './runner';

export interface Jobs {
  /** Which model is downloading and how far (0–1). */
  download: { id: ModelId; share: number } | null;
  /** Set after a download fails, until the next try. */
  downloadError: string | null;
  tagging: Progress | null;
  /** Shown after tagging ends: how it went. */
  taggingResult: string | null;
}

let jobs: Jobs = { download: null, downloadError: null, tagging: null, taggingResult: null };
const listeners = new Set<() => void>();
const set = (next: Partial<Jobs>) => {
  jobs = { ...jobs, ...next };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const getJobs = () => jobs;
export const useJobs = () => useSyncExternalStore(subscribe, getJobs, getJobs);

let downloadAbort: AbortController | null = null;
let taggingAbort: AbortController | null = null;

/** Downloads each model in turn (those not installed, or out of date). Resolves true if all are in place. */
export async function download(ids: ModelId[]): Promise<boolean> {
  if (jobs.download) return false;
  downloadAbort = new AbortController();
  set({ downloadError: null });
  let current: ModelId = ids[0];
  try {
    for (const id of ids) {
      if (isInstalled(id) && !needsUpdate(id)) continue;
      current = id;
      set({ download: { id, share: 0 } });
      await downloadModel(id, (share) => set({ download: { id, share } }), downloadAbort.signal);
    }
    set({ download: null });
    return true;
  } catch (error) {
    set({ download: null, downloadError: error instanceof DownloadCancelled ? null : `${MODELS[current].label}: ${(error as Error).message}` });
    return false;
  } finally {
    downloadAbort = null;
  }
}

export const cancelDownload = () => downloadAbort?.abort();

/** Tags these stickers (the ones not tagged yet, unless `again`). */
export async function tag(lib: Library, stickers: Sticker[], again = false): Promise<void> {
  if (jobs.tagging) return;
  const todo = untagged(stickers, again);
  if (!todo.length) return set({ taggingResult: 'Everything is tagged already.' });
  taggingAbort = new AbortController();
  set({ tagging: { done: 0, total: todo.length, failed: 0 }, taggingResult: null });
  try {
    const result = await tagAll(lib, todo, (tagging) => set({ tagging }), taggingAbort.signal);
    const stopped = taggingAbort.signal.aborted;
    const tagged = result.done - result.failed;
    set({
      tagging: null,
      taggingResult: `${stopped ? 'Stopped. ' : ''}Tagged ${tagged} of ${result.total}${result.failed ? `. ${result.failed} could not be read.` : '.'}${result.emojiNote ? ` ${result.emojiNote}` : ''}`,
    });
  } catch (error) {
    set({ tagging: null, taggingResult: `Tagging stopped: ${(error as Error).message}` });
  } finally {
    taggingAbort = null;
  }
}

export const cancelTagging = () => taggingAbort?.abort();

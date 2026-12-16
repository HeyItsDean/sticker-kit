// One soundbite plays at a time, like pressing pads on a soundboard: starting another stops the first, and pressing the
// one that is playing stops it. Anything can ask which one is playing, so its pad can show it.

import { useSyncExternalStore } from 'react';

let element: HTMLAudioElement | null = null;
let url: string | null = null;
let current: string | null = null;
const listeners = new Set<() => void>();

const set = (id: string | null) => {
  current = id;
  listeners.forEach((l) => l());
};

function release() {
  if (url) URL.revokeObjectURL(url);
  url = null;
}

export function stopSound() {
  element?.pause();
  release();
  set(null);
}

/** Plays a sound from its start. Resolves once it is playing; a sound that can't be played says why. */
export async function playSound(id: string, bytes: Uint8Array, mime: string): Promise<void> {
  if (current === id) return stopSound();
  element ??= new Audio();
  element.pause();
  release();
  url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
  element.src = url;
  element.onended = () => stopSound();
  element.onerror = () => stopSound();
  set(id);
  try {
    await element.play();
  } catch (error) {
    stopSound();
    throw new Error(error instanceof DOMException && error.name === 'NotAllowedError' ? 'Tap again to play.' : 'This browser can’t play that sound.');
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether this soundbite is the one playing. Only the pad that changes redraws. */
export const useIsPlaying = (id: string): boolean => useSyncExternalStore(subscribe, () => current === id);

/** The id of the soundbite that is playing, or null. */
export const usePlayingSound = (): string | null => useSyncExternalStore(subscribe, () => current);

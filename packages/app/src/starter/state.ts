// What has been handed over, kept on this device. Resetting only forgets that, so everything is offered again.
import { EMPTY_STARTER, parseStarter, type StarterState } from './catalog';

const KEY = 'sticker-kit.starter';

export function getStarter(): StarterState {
  try {
    const saved = localStorage.getItem(KEY);
    return saved ? parseStarter(JSON.parse(saved)) : EMPTY_STARTER;
  } catch {
    return EMPTY_STARTER;
  }
}

export function setStarter(state: StarterState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Not kept after the app closes; the worst case is the pack is offered again, and duplicates are merged.
  }
}

/** Forget what was handed over, so the next check offers the whole pack again. */
export const resetStarter = (): void => setStarter(EMPTY_STARTER);

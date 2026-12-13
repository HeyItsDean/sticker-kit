// What the journey remembers on this device: whether it is on, the person's own place, the collections it is off for,
// the ids of the hops they made (so they can take them back), and plain counters for the badges. Never synced, never sent.
import { useCallback, useSyncExternalStore } from 'react';
import type { JourneyEvent } from './events';

const KEY = 'sticker-kit.journey';
const MAX_MINE = 5000;
const MAX_DAYS = 400;

export interface JourneyState {
  /** Opt-in. Off until the person turns it on and picks a place. */
  on: boolean;
  /** Two-letter country code the person chose as theirs. Hops only ever carry this. */
  place: string;
  /** Collection ids journeys are switched off for. */
  quiet: string[];
  /** Ids of hops this person added, so "clear my hops" can find them. */
  mine: string[];
  counters: { added: number; made: number; shared: number; received: number; packs: number; packsShared: number };
  /** Days (YYYY-MM-DD) something happened. Kept from earlier versions; nothing is made of it any more. */
  days: string[];
  /** Badge id → the day (ms) it was first earned. */
  unlocked: Record<string, number>;
}

export const EMPTY_STATE: JourneyState = {
  on: false,
  place: '',
  quiet: [],
  mine: [],
  counters: { added: 0, made: 0, shared: 0, received: 0, packs: 0, packsShared: 0 },
  days: [],
  unlocked: {},
};

const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-max) : []);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** Reads what was saved, tolerating anything: a damaged or older value just gives the plain starting state. */
export function parseState(raw: unknown): JourneyState {
  const from = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, any>;
  const place = typeof from.place === 'string' && /^[A-Z]{2}$/.test(from.place) ? from.place : '';
  const counters = (typeof from.counters === 'object' && from.counters ? from.counters : {}) as Record<string, unknown>;
  const unlocked: Record<string, number> = {};
  if (typeof from.unlocked === 'object' && from.unlocked)
    for (const [id, when] of Object.entries(from.unlocked)) if (typeof when === 'number') unlocked[id.slice(0, 40)] = when;
  return {
    on: from.on === true && place !== '',
    place,
    quiet: strings(from.quiet, 500),
    mine: strings(from.mine, MAX_MINE).filter((id) => /^[0-9a-f]{12}$/.test(id)),
    counters: { added: count(counters.added), made: count(counters.made), shared: count(counters.shared), received: count(counters.received), packs: count(counters.packs), packsShared: count(counters.packsShared) },
    days: strings(from.days, MAX_DAYS).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    unlocked,
  };
}

export const dayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Applies one event to the counters and the list of active days. */
export function applyEvent(state: JourneyState, event: JourneyEvent, now: number): JourneyState {
  const counters = { ...state.counters };
  if (event.type === 'added') counters.added += event.count;
  else if (event.type === 'made') counters.made += event.count;
  else if (event.type === 'shared') counters.shared += event.count;
  else if (event.type === 'received') counters.received += event.count;
  else if (event.type === 'pack-shared') counters.packsShared += event.count;
  else counters.packs += event.count;
  const today = dayKey(now);
  const days = state.days.at(-1) === today ? state.days : [...state.days, today].slice(-MAX_DAYS);
  return { ...state, counters, days };
}

let state: JourneyState = EMPTY_STATE;
let memory: string | undefined;
const listeners = new Set<() => void>();

function load() {
  let saved: string | null | undefined = memory;
  if (saved === undefined) {
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      saved = null;
    }
  }
  try {
    state = parseState(saved ? JSON.parse(saved) : null);
  } catch {
    state = EMPTY_STATE;
  }
  listeners.forEach((l) => l());
}
if (typeof window !== 'undefined') {
  load();
  window.addEventListener('storage', (e) => e.key === KEY && load());
}

export const getJourney = (): JourneyState => state;

export function setJourney(update: (current: JourneyState) => JourneyState): void {
  const next = update(state);
  memory = JSON.stringify(next);
  try {
    localStorage.setItem(KEY, memory);
  } catch {
    // Not kept after the app closes; it still holds until then.
  }
  load();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useJourney(): readonly [JourneyState, (update: (current: JourneyState) => JourneyState) => void] {
  const value = useSyncExternalStore(subscribe, getJourney, () => EMPTY_STATE);
  return [value, useCallback((update) => setJourney(update), [])] as const;
}

/** Notes the id of a hop the person just made, so it can be taken back later. */
export const rememberHop = (id: string) => setJourney((s) => ({ ...s, mine: [...s.mine, id].slice(-MAX_MINE) }));

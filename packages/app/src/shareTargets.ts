// The small platform buttons in a sticker's details: which platforms are shown, in what order, and how a finished file
// is handed over on each kind of device. Plain functions, so the decisions can be tested without a screen.

import type { SendAction } from './platform';
import { platformById, type Platform } from './platforms/profiles';

/** Platforms that can be a button, in the order they start in. The first four are on to begin with. */
export const SHARE_IDS = ['whatsapp', 'telegram', 'signal', 'discord', 'imessage', 'line', 'slack', 'x'] as const;
const STARTS_ON = new Set(['whatsapp', 'telegram', 'signal', 'discord']);

export interface ShareChoice {
  /** Every platform that can be a button, in the person's order. */
  order: string[];
  /** The ones turned off. */
  off: string[];
}

export const DEFAULT_SHARE: ShareChoice = { order: [...SHARE_IDS], off: SHARE_IDS.filter((id) => !STARTS_ON.has(id)) };

/** Reads what was saved and repairs it: unknown ids dropped, new platforms added at the end, nothing twice. */
export function readShareChoice(saved: unknown): ShareChoice {
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && (SHARE_IDS as readonly string[]).includes(id)) : []);
  const raw = saved as Partial<ShareChoice> | null;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.order)) return { order: [...DEFAULT_SHARE.order], off: [...DEFAULT_SHARE.off] };
  const order = [...new Set(list(raw.order))];
  const added = SHARE_IDS.filter((id) => !order.includes(id));
  // A platform added in a later version starts the way a new person would see it.
  const off = [...new Set([...list(raw.off), ...added.filter((id) => !STARTS_ON.has(id))])];
  return { order: [...order, ...added], off };
}

/** The platforms to show as buttons, in order. */
export function shownPlatforms(choice: ShareChoice): Platform[] {
  return choice.order.filter((id) => !choice.off.includes(id)).flatMap((id) => platformById(id) ?? []);
}

/** What to call each platform's app in a hint, where its name is not what the button says. */
const APP: Record<string, string> = { x: 'X', imessage: 'Messages', line: 'LINE', slack: 'Slack' };
/** The short name on a button: "Discord sticker" is just Discord here. */
export const buttonLabel = (platform: Platform): string => (platform.id === 'slack' ? 'Slack' : platform.label.replace(/ sticker$/, ''));

export const appName = (platform: Platform): string => APP[platform.id] ?? buttonLabel(platform);

export interface Delivery {
  action: SendAction;
  /** Said after it works, so the person knows the last step. */
  hint: (platform: Platform) => string;
}

/**
 * How a file made for a platform leaves this device. The share sheet is the platform's own way and goes first. Failing
 * that the file is copied, so it can be pasted straight in (a moving picture can only be copied as a file), and failing
 * that it is saved. A page can't pick the app in a share sheet or open a chat with the sticker in it, so each hint says
 * what is left to do.
 */
export function chooseDelivery(actions: readonly SendAction[], animated: boolean): Delivery {
  if (actions.includes('share')) return { action: 'share', hint: (p) => `Pick ${appName(p)} in the share sheet.` };
  if (actions.includes('copyFile')) return { action: 'copyFile', hint: (p) => `Copied. Paste it into ${appName(p)}.` };
  if (actions.includes('copy') && !animated) return { action: 'copy', hint: (p) => `Copied. Paste it into ${appName(p)}.` };
  return { action: 'save', hint: (p) => `Saved. Add it to a chat in ${appName(p)}.` };
}

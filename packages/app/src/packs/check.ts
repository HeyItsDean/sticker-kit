// The short checklist shown before a pack is made, and again once the files are ready: how many stickers go where, whether a
// pack is too big or too small, and what is missing (emoji, a licence, an author). Pure: it only counts.

import { licenseById, type Sticker } from '@stickerkit/core';
import type { Made } from '../platforms/export';
import { isSupported, specFor, type Platform } from '../platforms/profiles';

export type Level = 'pass' | 'warn' | 'fail';
export interface Item {
  level: Level;
  text: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How many packs of at most `max` a list needs, spread evenly so none is left tiny. */
export function splitEven<T>(list: T[], max: number): T[][] {
  if (!list.length) return [];
  const count = Math.ceil(list.length / max);
  const base = Math.floor(list.length / count);
  const extra = list.length % count;
  const parts: T[][] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const size = base + (i < extra ? 1 : 0);
    parts.push(list.slice(at, at + size));
    at += size;
  }
  return parts;
}

/** What the platform can take of these stickers, before anything is converted. */
export function takes(platform: Platform, stickers: Sticker[]): Sticker[] {
  return stickers.filter((s) => {
    const spec = specFor(platform, s.animated);
    return !!spec && isSupported(spec);
  });
}

export interface PackFacts {
  author: string;
  /** What each sticker's file turned out to be, once made. Leave out before the work is done. */
  made?: Map<string, Made>;
  keyOf?: (sticker: Sticker, platform: Platform) => string;
}

export function checkPack(stickers: Sticker[], platforms: Platform[], facts: PackFacts): Item[] {
  const items: Item[] = [];
  if (!stickers.length) return [{ level: 'fail', text: 'Nothing to put in a pack.' }];

  for (const platform of platforms) {
    const accepted = takes(platform, stickers);
    const left = stickers.length - accepted.length;
    const rule = platform.pack;
    const label = platform.label;
    if (!accepted.length) {
      items.push({ level: 'fail', text: `${label}: none of these can go there.` });
      continue;
    }
    if (!rule) {
      items.push({ level: 'pass', text: `${label}: ${plural(accepted.length, 'file')}${left ? `, ${left} left out` : ''}.` });
      continue;
    }
    const groups = rule.splitMoving
      ? ([
          ['still', accepted.filter((s) => !s.animated)],
          ['moving', accepted.filter((s) => s.animated)],
        ] as const)
      : ([['', accepted]] as const);
    for (const [kind, group] of groups) {
      if (!group.length) continue;
      const name = kind ? `${label} ${kind}` : label;
      const parts = splitEven(group, rule.max);
      if (rule.min && parts.some((p) => p.length < rule.min!)) {
        items.push({ level: 'warn', text: `${name}: ${plural(group.length, 'sticker')}, ${label} packs need at least ${rule.min}. No pack file is made for these.` });
      } else if (parts.length > 1) {
        items.push({ level: 'pass', text: `${name}: ${plural(group.length, 'sticker')}, split into ${parts.length} packs (up to ${rule.max} each)${rule.tray ? `, icons from the first of each` : ''}.` });
      } else {
        items.push({ level: 'pass', text: `${name}: ${plural(group.length, 'sticker')}, one pack (up to ${rule.max})${rule.tray ? `, icon from the first` : ''}.` });
      }
    }
    if (left) items.push({ level: 'warn', text: `${label}: ${plural(left, 'sticker')} can’t go there and ${left === 1 ? 'is' : 'are'} left out.` });
  }

  // Emoji, once for all the platforms that want them.
  const wanting = platforms.filter((p) => p.pack && takes(p, stickers).length);
  if (wanting.length) {
    const names = wanting.map((p) => p.label).join(', ');
    const noEmoji = stickers.filter((s) => !s.emoji?.length).length;
    if (noEmoji) items.push({ level: 'warn', text: `${plural(noEmoji, 'sticker has', 'stickers have')} no emoji. ${names} want${wanting.length === 1 ? 's' : ''} one, so 🙂 is used.` });
    for (const p of wanting) {
      const tooMany = takes(p, stickers).filter((s) => (s.emoji?.length ?? 0) > p.pack!.emojiMax).length;
      if (tooMany) items.push({ level: 'warn', text: `${p.label} takes ${p.pack!.emojiMax === 1 ? 'one emoji' : `up to ${p.pack!.emojiMax} emoji`}. ${plural(tooMany, 'sticker has', 'stickers have')} more; the extra are left off.` });
    }
  }

  if (facts.made) {
    for (const platform of platforms) {
      const results = stickers.flatMap((s) => {
        const m = facts.made!.get(facts.keyOf!(s, platform));
        return m ? [m] : [];
      });
      if (!results.length) continue;
      const fail = results.filter((m) => m.level === 'fail' || m.level === 'skip').length;
      const warn = results.filter((m) => m.level === 'warn').length;
      if (fail) items.push({ level: 'fail', text: `${platform.label}: ${plural(fail, 'file')} miss${fail === 1 ? 'es' : ''} a rule or can’t be made. They’re left out unless you tick them.` });
      else if (warn) items.push({ level: 'warn', text: `${platform.label}: ${plural(warn, 'file')} worth a look.` });
    }
  }

  const noLicense = stickers.filter((s) => !s.license || s.license === 'unknown').length;
  if (noLicense) items.push({ level: 'warn', text: `${plural(noLicense, 'sticker')} ${noLicense === 1 ? 'has' : 'have'} no licence, so license.txt says “not sure”. Only share what you may.` });
  const restricted = stickers.filter((s) => s.license === 'proprietary' || s.license === 'cc-by-nc').length;
  if (restricted) items.push({ level: 'warn', text: `${plural(restricted, 'sticker')} ${restricted === 1 ? 'is' : 'are'} “${licenseById('proprietary')!.label}” or non-commercial. Check before you share the pack.` });
  if (!facts.author.trim()) items.push({ level: 'warn', text: 'No author set. Add your name under Pack details.' });
  return items;
}

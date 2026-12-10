// Making one sticker fit one platform: pick the rules for its kind, convert and squeeze with the engine, then check the
// result against the same rules. Nothing here touches the screen or the library.

import { zipSync } from 'fflate';
import { DEFAULT_CHOICES, type Outcome } from '../shrink/engine';
import { exportTargets, movingFormatFor, presetTarget, videoTarget, type MovingFormat, type Target } from '../shrink/presets';
import type { Choices } from '../shrink/engine';
import { isSupported, platformById, specFor, type Platform, type Spec } from './profiles';
import { vp9Support, type Vp9Support } from '../compress/vp9';
import { LottieError, readLottie } from '../lottie/lottie';
import { makeTgs } from '../lottie/tgs';
import { getDetails, outgoing } from '../settings';
import { adviceFor, type Advice, type Quality } from '../compress/qa';
import { probe, type Probe } from './probe';
import { summary, validate, type Level, type Report } from './validate';

export interface Source {
  name: string;
  bytes: Uint8Array;
  animated: boolean;
  /** The sticker's own type, for catching a mislabelled file. */
  mime?: string;
  /** The Lottie animation this sticker was made from, when it was. Lets Telegram get a crisp vector sticker. */
  lottie?: Uint8Array;
}

export interface Made {
  platform: Platform;
  /** pass and warn can be used; fail has a file that misses a rule; skip has no file. */
  level: Level | 'skip';
  bytes: Uint8Array | null;
  mime: string;
  ext: string;
  report: Report | null;
  /** One line for a person. */
  note: string;
  /** True when the original already met the rules and was left alone. */
  untouched: boolean;
  /** A second line worth showing: what was changed or why a better kind wasn't possible. */
  info?: string;
  /** Things worth a look in a moving sticker that no platform rule covers: flashing, a blank first frame, a jump when it loops. Never blocks. */
  advice?: Advice[];
}

/** Runs the engine. Passed in so the work can happen in a worker. */
export type Run = (bytes: Uint8Array, animated: boolean, target: Target, choices: Choices) => Promise<Outcome>;

const EXT: Record<Probe['format'], { ext: string; mime: string }> = {
  png: { ext: 'png', mime: 'image/png' },
  apng: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
  gif: { ext: 'gif', mime: 'image/gif' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  webm: { ext: 'webm', mime: 'video/webm' },
  tgs: { ext: 'tgs', mime: 'application/x-tgsticker' },
};

const ownFormat = (facts: Probe | null): MovingFormat | null => (facts?.animated && (facts.format === 'gif' || facts.format === 'webp' || facts.format === 'apng') ? facts.format : null);

function skip(platform: Platform, note: string): Made {
  return { platform, level: 'skip', bytes: null, mime: '', ext: '', report: null, note, untouched: false };
}

function made(platform: Platform, spec: Spec, bytes: Uint8Array, animated: boolean, untouched: boolean): Made {
  const report = validate(bytes, spec, undefined, animated);
  const kind = EXT[report.facts?.format ?? 'png'];
  return { platform, level: report.level, bytes, mime: kind.mime, ext: kind.ext, report, note: summary(report), untouched };
}

/** What this device can do that the platforms need. Found once, by asking the browser. */
export interface Abilities {
  video: Vp9Support;
}

let asked: Promise<Abilities> | null = null;
export const abilities = (): Promise<Abilities> => (asked ??= vp9Support().then((video) => ({ video })));

/**
 * Why a sticker can't go to a platform at all, or null when it can. `can` is what the device is able to do (once known);
 * `vector` is true for a sticker made from a Lottie animation, which Telegram can take as a .tgs without any video.
 */
export function whyNot(platform: Platform, animated: boolean, can?: Abilities | null, vector = false): string | null {
  const spec = specFor(platform, animated);
  if (!spec) return animated ? 'Doesn’t take moving stickers' : 'Takes moving stickers only';
  if (!isSupported(spec)) return spec.unsupportedReason ?? 'Not supported yet';
  if (animated && spec.formats.includes('webm') && can && !can.video.ok && !(vector && platform.id === 'telegram')) return can.video.why;
  return null;
}

/** A Lottie sticker as a Telegram .tgs, checked. Says why not when it can't be one. */
function tryTgs(source: Source): { made: Made | null; why: string } {
  const platform = platformById('telegram-tgs');
  const spec = platform && specFor(platform, true);
  if (!source.lottie || !platform || !spec) return { made: null, why: '' };
  try {
    const result = makeTgs(readLottie(source.lottie).json);
    if (!result.bytes) return { made: null, why: result.problems.join('. ') };
    const found = made(platform, spec, result.bytes, true, false);
    if (found.level !== 'pass') return { made: null, why: summary(found.report!) };
    return { made: { ...found, info: ['Vector sticker, sharp at any size', ...result.changes].join('. ') }, why: '' };
  } catch (error) {
    return { made: null, why: error instanceof LottieError ? error.message : '' };
  }
}

/**
 * The sticker as this platform wants it, checked. A file that already meets every rule is left exactly as it is;
 * otherwise it is converted and squeezed from the file given, and the result is checked again.
 */
export async function makeFor(source: Source, platform: Platform, run: Run, look?: Look): Promise<Made> {
  let result = await makeOne(source, platform, run);
  // A file that was already fine is sent as it is, so take private details out of it here; anything re-encoded has none.
  if (result.untouched && result.bytes && getDetails() !== 'keep') result = { ...result, bytes: outgoing(result.bytes) };
  // The checklist from the guidebook that has no platform rule: flashing, a recognisable first frame, a clean loop.
  if (look && result.bytes && result.level !== 'skip' && result.report?.facts?.animated && (result.ext === 'gif' || result.ext === 'webp')) {
    const advice = adviceFor(await look(result.bytes));
    if (advice.length) return { ...result, advice };
  }
  return result;
}

/** Looks at a finished picture's frames. Passed in so it can run in a worker. */
export type Look = (bytes: Uint8Array) => Promise<Quality | null>;

async function makeOne(source: Source, platform: Platform, run: Run): Promise<Made> {
  const rule = specFor(platform, source.animated);
  // Telegram takes a vector .tgs for a Lottie sticker, which is smaller and sharper than video, when it is allowed.
  let noVector = '';
  if (platform.id === 'telegram' && source.animated && source.lottie) {
    const vector = tryTgs(source);
    if (vector.made) return { ...vector.made, platform };
    noVector = vector.why;
  }
  const can = source.animated && rule?.formats.includes('webm') ? await abilities() : null;
  const blocked = whyNot(platform, source.animated, can);
  if (blocked) return skip(platform, noVector ? `${blocked} (No vector .tgs either: ${noVector})` : blocked);
  const spec = rule!;

  const original = validate(source.bytes, spec, undefined, source.animated);
  if (original.level === 'pass') return made(platform, spec, source.bytes, source.animated, true);

  const facts = probe(source.bytes);
  const video = source.animated ? videoTarget(spec, facts?.width ?? 512, facts?.height ?? 512) : null;
  const width = facts?.width ?? 512;
  const height = facts?.height ?? 512;
  // A moving picture goes to the platform's format, or stays in its own where the platform takes that too.
  const formats = (['gif', 'webp', 'apng'] as const).filter((f) => spec.formats.includes(f));
  const choices: Choices = { ...DEFAULT_CHOICES };
  if (source.animated && formats.length) choices.moving = { ...choices.moving, format: movingFormatFor({ target: presetTarget(spec), formats }, ownFormat(facts)) };

  let best: Made | null = null;
  let lastError = '';
  for (const target of video ? [video] : exportTargets(spec, width, height)) {
    let outcome: Outcome;
    try {
      outcome = await run(source.bytes, source.animated, target, choices);
    } catch (error) {
      if ((error as Error).message === 'Stopped') throw error;
      lastError = (error as Error).message;
      continue;
    }
    const bytes = outcome.status === 'already' ? source.bytes : outcome.bytes;
    if (!bytes) {
      lastError = outcome.detail;
      continue;
    }
    const attempt = made(platform, spec, bytes, source.animated, false);
    if (!best || rank(attempt.level) < rank(best.level) || (attempt.level === best.level && bytes.length < best.bytes!.length)) best = attempt;
    if (attempt.level !== 'fail') break;
  }
  if (best && noVector) best = { ...best, info: `No vector .tgs: ${noVector}` };
  // The engine couldn't do anything (a format it can't read): the original is the honest answer, with what is wrong with it.
  if (!best) {
    if (original.facts && original.level !== 'fail') return made(platform, spec, source.bytes, source.animated, true);
    return { ...made(platform, spec, source.bytes, source.animated, true), note: lastError ? `${lastError}. ${summary(original)}` : summary(original) };
  }
  return best;
}

const rank = (level: Level | 'skip') => ({ pass: 0, warn: 1, fail: 2, skip: 3 })[level];

/** Several files in one zip, a folder for each platform. Same names in one folder get a number. */
export function zipEntries(entries: { folder: string; fileName: string; bytes: Uint8Array }[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const { folder, fileName, bytes } of entries) {
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot) : '';
    let path = `${folder}/${fileName}`;
    for (let n = 2; path in files; n++) path = `${folder}/${stem} ${n}${ext}`;
    files[path] = bytes;
  }
  // Pictures are already compressed, so storing them is as small and quicker.
  return zipSync(files, { level: 0 });
}


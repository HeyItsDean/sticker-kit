// Making one sticker fit one platform: pick the rules for its kind, convert and squeeze with the engine, then check the
// result against the same rules. Nothing here touches the screen or the library.

import { zipSync } from 'fflate';
import { DEFAULT_CHOICES, type Outcome } from '../shrink/engine';
import { exportTargets, movingFormatFor, presetTarget, type MovingFormat, type Target } from '../shrink/presets';
import type { Choices } from '../shrink/engine';
import { isSupported, specFor, type Platform, type Spec } from './profiles';
import { probe, type Probe } from './probe';
import { summary, validate, type Level, type Report } from './validate';

export interface Source {
  name: string;
  bytes: Uint8Array;
  animated: boolean;
  /** The sticker's own type, for catching a mislabelled file. */
  mime?: string;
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
}

/** Runs the engine. Passed in so the work can happen in a worker. */
export type Run = (bytes: Uint8Array, animated: boolean, target: Target, choices: Choices) => Promise<Outcome>;

const EXT: Record<Probe['format'], { ext: string; mime: string }> = {
  png: { ext: 'png', mime: 'image/png' },
  apng: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
  gif: { ext: 'gif', mime: 'image/gif' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
};

const ownFormat = (facts: Probe | null): MovingFormat | null => (facts?.animated && facts.format !== 'jpeg' && facts.format !== 'png' ? facts.format : null);

function skip(platform: Platform, note: string): Made {
  return { platform, level: 'skip', bytes: null, mime: '', ext: '', report: null, note, untouched: false };
}

function made(platform: Platform, spec: Spec, bytes: Uint8Array, animated: boolean, untouched: boolean): Made {
  const report = validate(bytes, spec, undefined, animated);
  const kind = EXT[report.facts?.format ?? 'png'];
  return { platform, level: report.level, bytes, mime: kind.mime, ext: kind.ext, report, note: summary(report), untouched };
}

/** Why a sticker can't go to a platform at all, or null when it can. */
export function whyNot(platform: Platform, animated: boolean): string | null {
  const spec = specFor(platform, animated);
  if (!spec) return animated ? 'Doesn’t take moving stickers' : 'Takes moving stickers only';
  if (!isSupported(spec)) return spec.unsupportedReason ?? 'Not supported yet';
  return null;
}

/**
 * The sticker as this platform wants it, checked. A file that already meets every rule is left exactly as it is;
 * otherwise it is converted and squeezed from the file given, and the result is checked again.
 */
export async function makeFor(source: Source, platform: Platform, run: Run): Promise<Made> {
  const blocked = whyNot(platform, source.animated);
  if (blocked) return skip(platform, blocked);
  const spec = specFor(platform, source.animated)!;

  const original = validate(source.bytes, spec, undefined, source.animated);
  if (original.level === 'pass') return made(platform, spec, source.bytes, source.animated, true);

  const facts = probe(source.bytes);
  const width = facts?.width ?? 512;
  const height = facts?.height ?? 512;
  // A moving picture goes to the platform's format, or stays in its own where the platform takes that too.
  const formats = (['gif', 'webp', 'apng'] as const).filter((f) => spec.formats.includes(f));
  const choices: Choices = { ...DEFAULT_CHOICES };
  if (source.animated && formats.length) choices.moving = { ...choices.moving, format: movingFormatFor({ target: presetTarget(spec), formats }, ownFormat(facts)) };

  let best: Made | null = null;
  let lastError = '';
  for (const target of exportTargets(spec, width, height)) {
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


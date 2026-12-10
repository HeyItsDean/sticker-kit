// Checks a sticker file against a platform's rules and says, in plain words, what passes and what to change.

import { formatName, limitLabel, type FileFormat, type Spec } from './profiles';
import { probe, type Probe } from './probe';

export type Level = 'pass' | 'warn' | 'fail';

export interface Check {
  id: 'format' | 'size' | 'dimensions' | 'duration' | 'fps' | 'frames' | 'loop' | 'alpha' | 'audio' | 'features';
  level: Level;
  /** What was found, in a few words. */
  found: string;
  /** What to change. Only on a warning or failure. */
  fix?: string;
}

export interface Report {
  /** The worst of the checks. */
  level: Level;
  checks: Check[];
  facts: Probe | null;
}

const RANK: Record<Level, number> = { pass: 0, warn: 1, fail: 2 };
const worst = (checks: Check[]): Level => checks.reduce<Level>((w, c) => (RANK[c.level] > RANK[w] ? c.level : w), 'pass');

/** The kind of file a name or type claims to be, for catching a mislabelled file. */
export function declaredFormat(nameOrMime: string): FileFormat | null {
  const s = nameOrMime.toLowerCase();
  if (s.includes('gif')) return 'gif';
  if (s.includes('webp')) return 'webp';
  if (s.includes('jpeg') || s.includes('jpg')) return 'jpeg';
  if (s.includes('apng')) return 'apng';
  if (s.includes('png')) return 'png';
  if (s.includes('webm')) return 'webm';
  if (s.includes('tgs')) return 'tgs';
  return null;
}

const ms = (n: number) => `${Math.round(n / 100) / 10} s`;

function sizeCheck(facts: Probe, spec: Spec): Check {
  const rule = spec.size;
  const { width: w, height: h } = facts;
  const found = `${w} × ${h}`;
  if (rule.kind === 'any') return { id: 'dimensions', level: 'pass', found };
  if (rule.kind === 'exact') {
    if (w === h && rule.sizes.includes(w)) return { id: 'dimensions', level: 'pass', found };
    const want = rule.sizes.length === 1 ? `${rule.sizes[0]} × ${rule.sizes[0]}` : `${rule.sizes.join(', ')} square`;
    return { id: 'dimensions', level: 'fail', found, fix: `Resize to ${want}` };
  }
  if (w > rule.width || h > rule.height) return { id: 'dimensions', level: 'fail', found, fix: `Resize to fit inside ${rule.width} × ${rule.height}` };
  if (rule.pad && w !== h) return { id: 'dimensions', level: 'warn', found, fix: 'Put it on a square canvas' };
  if (rule.wantsFull && Math.max(w, h) < Math.max(rule.width, rule.height)) return { id: 'dimensions', level: 'warn', found, fix: `One side should be exactly ${Math.max(rule.width, rule.height)}` };
  return { id: 'dimensions', level: 'pass', found };
}

/**
 * Checks a file against a platform's rules for one kind of sticker. `declared` is the name or type the file claims,
 * so a PNG called .webp is caught. Never throws: a file that can't be read fails the format check.
 */
export function validate(bytes: Uint8Array, spec: Spec, declared?: string, expectAnimated?: boolean): Report {
  const facts = probe(bytes);
  const checks: Check[] = [];
  if (!facts) {
    checks.push({ id: 'format', level: 'fail', found: 'Not a picture Sticker Kit can read', fix: `Use ${spec.formats.map(formatName).join(' or ')}` });
    return { level: 'fail', checks, facts: null };
  }
  const want = spec.formats.map(formatName).join(' or ');

  // Format: what the bytes are, and whether the platform takes it. A GIF or APNG with one frame is a still of that kind.
  const real = facts.format;
  const claimed = declared ? declaredFormat(declared) : null;
  const sameKind = (a: FileFormat, b: FileFormat) => a === b || (a === 'apng' && b === 'png') || (a === 'png' && b === 'apng');
  if (claimed && !sameKind(claimed, real)) {
    checks.push({ id: 'format', level: 'fail', found: `Named ${formatName(claimed)} but really ${formatName(real)}`, fix: `Convert to ${want}` });
  } else if (spec.formats.includes(real) || (real === 'png' && spec.formats.includes('apng'))) {
    checks.push({ id: 'format', level: 'pass', found: formatName(real) });
  } else {
    checks.push({ id: 'format', level: 'fail', found: formatName(real), fix: `Convert to ${want}` });
  }
  if (facts.animated && expectAnimated === false) {
    checks.push({ id: 'frames', level: 'fail', found: `Moving, ${facts.frames} frames`, fix: 'Use a still picture' });
  }

  // Video: the codec and sound, which a platform may forbid.
  if (facts.format === 'webm') {
    if (facts.codec && facts.codec !== 'V_VP9') checks.push({ id: 'format', level: 'fail', found: `WebM, but ${facts.codec.replace('V_', '')} video`, fix: 'Encode the video with VP9' });
    if (spec.audio === false && facts.audio) checks.push({ id: 'audio', level: 'fail', found: 'Has a sound track', fix: 'Remove the sound' });
  }
  // Vector: what the platform can't play.
  if (facts.format === 'tgs' && facts.unsupported?.length) {
    checks.push({ id: 'features', level: 'fail', found: facts.unsupported.join(', '), fix: `Telegram can’t play ${facts.unsupported.join(', ').toLowerCase()}. Take them out in your animation tool` });
  }
  if (facts.format === 'tgs' && spec.recFps) {
    const fps = facts.durationMs ? (facts.frames * 1000) / facts.durationMs : 0;
    if (Math.abs(fps - spec.recFps) > 0.5) checks.push({ id: 'fps', level: 'warn', found: `${Math.round(fps)} fps`, fix: `Telegram asks for ${spec.recFps} frames a second` });
  }

  checks.push(sizeCheck(facts, spec));

  checks.push(
    facts.bytes <= spec.maxBytes
      ? { id: 'size', level: 'pass', found: `${limitLabel(facts.bytes)}` }
      : { id: 'size', level: 'fail', found: limitLabel(facts.bytes), fix: `Squeeze to under ${limitLabel(spec.maxBytes)}` },
  );

  if (facts.animated) {
    if (spec.maxDurationMs && facts.durationMs > spec.maxDurationMs) {
      checks.push({ id: 'duration', level: 'fail', found: ms(facts.durationMs), fix: `Trim to ${ms(spec.maxDurationMs)} or less` });
    } else if (spec.recDurationMs && facts.durationMs > spec.recDurationMs) {
      checks.push({ id: 'duration', level: 'warn', found: ms(facts.durationMs), fix: `Best at ${ms(spec.recDurationMs)} or less` });
    } else if (spec.maxDurationMs) {
      checks.push({ id: 'duration', level: 'pass', found: ms(facts.durationMs) });
    }
    const fps = facts.durationMs ? (facts.frames * 1000) / facts.durationMs : 0;
    if (spec.maxFps) {
      checks.push(
        fps <= spec.maxFps + 0.5
          ? { id: 'fps', level: 'pass', found: `${Math.round(fps)} fps` }
          : { id: 'fps', level: 'fail', found: `${Math.round(fps)} fps`, fix: `Lower to ${spec.maxFps} frames a second or less` },
      );
    }
    if (spec.minFrameMs && facts.minFrameMs < spec.minFrameMs) {
      checks.push({ id: 'fps', level: 'fail', found: `A frame lasts ${facts.minFrameMs} ms`, fix: `Every frame must last at least ${spec.minFrameMs} ms` });
    }
    if (spec.minFrames && facts.frames < spec.minFrames) {
      checks.push({ id: 'frames', level: 'fail', found: `${facts.frames} frames`, fix: `Needs at least ${spec.minFrames} frames` });
    } else if (spec.maxFrames && facts.frames > spec.maxFrames) {
      checks.push({ id: 'frames', level: 'fail', found: `${facts.frames} frames`, fix: `Keep ${spec.maxFrames} frames or fewer` });
    }
    if (spec.plays && facts.plays !== null) {
      const plays = facts.plays === 0 ? Infinity : facts.plays;
      if (plays < spec.plays.min || plays > spec.plays.max) checks.push({ id: 'loop', level: 'fail', found: facts.plays === 0 ? 'Loops forever' : `Plays ${facts.plays} times`, fix: `Play ${spec.plays.min} to ${spec.plays.max} times` });
    } else if (spec.loop === 'forever' && facts.plays !== 0) {
      checks.push({ id: 'loop', level: 'warn', found: facts.plays === 1 ? 'Plays once' : `Plays ${facts.plays} times`, fix: 'Make it loop forever' });
    }
  }

  if (!facts.hasAlpha && spec.alpha === 'recommended') {
    checks.push({ id: 'alpha', level: 'warn', found: 'No see-through background', fix: 'Remove the background so it sits cleanly in a chat' });
  }

  return { level: worst(checks), checks, facts };
}

/** A line for a person: what passed, or the first thing to fix. */
export function summary(report: Report): string {
  if (report.level === 'pass') return 'Ready to use';
  const first = report.checks.find((c) => c.level === report.level)!;
  return first.fix ?? first.found;
}

export const problems = (report: Report): Check[] => report.checks.filter((c) => c.level !== 'pass');

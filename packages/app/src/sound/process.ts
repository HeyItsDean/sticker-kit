// Editing a soundbite. The sound is held as plain numbers (one list per channel) and every step is ordinary arithmetic,
// so the same code makes the live preview, the saved file and the tests. Nothing here needs a browser.

export interface Pcm {
  /** One list of samples, -1 to 1, per channel. All the same length. */
  channels: Float32Array[];
  rate: number;
}

export type SoundFormat = 'm4a' | 'weba' | 'wav';
export type SoundQuality = 'high' | 'balanced' | 'small';

export interface SoundEdit {
  /** Seconds. `to` is null for the end of the sound. */
  from: number;
  to: number | null;
  /** How much louder or quieter, 0 to 3 (300 %). */
  volume: number;
  /** Makes the loudest moment as loud as it can be without clipping, before the volume is applied. */
  normalize: boolean;
  /** Seconds of rising volume at the start and falling volume at the end. */
  fadeIn: number;
  fadeOut: number;
  /** 0.5 to 2. Faster is higher pitched, like a tape; that is part of the fun. */
  speed: number;
  reverse: boolean;
  /** Mixes the channels into one, which makes the file smaller. */
  mono: boolean;
  format: SoundFormat;
  quality: SoundQuality;
}

export const NEUTRAL_SOUND: SoundEdit = {
  from: 0,
  to: null,
  volume: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  speed: 1,
  reverse: false,
  mono: false,
  format: 'm4a',
  quality: 'balanced',
};

export const SOUND_QUALITIES: { id: SoundQuality; label: string; note: string }[] = [
  { id: 'high', label: 'High', note: 'Plenty of detail. Good for music and voices you want to keep clean.' },
  { id: 'balanced', label: 'Balanced', note: 'A good size without any difference you would hear. A good default for chats.' },
  { id: 'small', label: 'Small', note: 'As small as it sounds acceptable. Best for tight size limits.' },
];

export const SOUND_FORMATS: { id: SoundFormat; label: string; note: string }[] = [
  { id: 'm4a', label: 'M4A', note: 'AAC sound. Plays everywhere, and is what chat apps expect.' },
  { id: 'weba', label: 'WebM', note: 'Opus sound. Very small, but some apps (and iPhones before iOS 17.4) can’t play it.' },
  { id: 'wav', label: 'WAV', note: 'Untouched sound with no compression. Big files, but nothing is lost.' },
];

/** The longest a soundbite may be, in seconds. */
export const MAX_SECONDS = 300;

export const isNeutralSound = (edit: SoundEdit): boolean =>
  edit.from === 0 && edit.to === null && edit.volume === 1 && !edit.normalize && edit.fadeIn === 0 && edit.fadeOut === 0 && edit.speed === 1 && !edit.reverse && !edit.mono;

const finite = (value: unknown, fallback: number, low: number, high: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;

/** An edit read back from storage: each part checked, the rest taken from the defaults. */
export function normaliseSoundEdit(raw: unknown): SoundEdit {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const from = finite(saved.from, 0, 0, 3600);
  return {
    from,
    to: typeof saved.to === 'number' && Number.isFinite(saved.to) && saved.to > from ? Math.min(3600, saved.to) : null,
    volume: finite(saved.volume, 1, 0, 3),
    normalize: saved.normalize === true,
    fadeIn: finite(saved.fadeIn, 0, 0, 30),
    fadeOut: finite(saved.fadeOut, 0, 0, 30),
    speed: finite(saved.speed, 1, 0.5, 2),
    reverse: saved.reverse === true,
    mono: saved.mono === true,
    format: (['m4a', 'weba', 'wav'] as const).find((f) => f === saved.format) ?? 'm4a',
    quality: (['high', 'balanced', 'small'] as const).find((q) => q === saved.quality) ?? 'balanced',
  };
}

export const durationOf = (pcm: Pcm): number => (pcm.channels[0]?.length ?? 0) / pcm.rate;

/** What the end of the edit is, in seconds: its own end, or the sound's. */
export const endOf = (edit: Pick<SoundEdit, 'to'>, duration: number): number => Math.min(duration, edit.to ?? duration);

/** The length in seconds the finished sound will have. */
export const resultSeconds = (edit: SoundEdit, duration: number): number => Math.max(0, endOf(edit, duration) - Math.min(edit.from, duration)) / edit.speed;

/** Loudness of the loudest sample that makes -1 dB (89 %), leaving a little room so encoding can't clip it. */
const PEAK = 0.89;

/** A soft limiter: untouched up to 90 %, then eased towards 100 % so a boosted sound never crackles. */
function soften(x: number): number {
  const a = Math.abs(x);
  if (a <= 0.9) return x;
  const eased = 0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1);
  return x < 0 ? -eased : eased;
}

/** Applies an edit to a sound and returns a new one. The format and quality only matter when saving. */
export function processPcm(source: Pcm, edit: SoundEdit): Pcm {
  const total = source.channels[0]?.length ?? 0;
  const start = Math.min(total, Math.max(0, Math.round(edit.from * source.rate)));
  const stop = Math.min(total, Math.max(start, Math.round(endOf(edit, total / source.rate) * source.rate)));
  let channels = source.channels.map((c) => c.slice(start, stop));

  if (edit.mono && channels.length > 1) {
    const mixed = new Float32Array(stop - start);
    for (const c of channels) for (let i = 0; i < mixed.length; i++) mixed[i] += c[i] / channels.length;
    channels = [mixed];
  }

  if (edit.speed !== 1 && channels[0].length > 1) {
    const length = Math.max(1, Math.floor(channels[0].length / edit.speed));
    channels = channels.map((c) => {
      const out = new Float32Array(length);
      for (let i = 0; i < length; i++) {
        const at = i * edit.speed;
        const whole = Math.floor(at);
        const next = c[Math.min(c.length - 1, whole + 1)];
        out[i] = c[whole] + (next - c[whole]) * (at - whole);
      }
      return out;
    });
  }

  if (edit.reverse) channels = channels.map((c) => c.slice().reverse());

  let gain = edit.volume;
  if (edit.normalize) {
    let peak = 0;
    for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
    if (peak > 0.0001) gain *= PEAK / peak;
  }

  const length = channels[0].length;
  const fadeIn = Math.min(Math.round(edit.fadeIn * source.rate), Math.floor(length / 2));
  const fadeOut = Math.min(Math.round(edit.fadeOut * source.rate), Math.floor(length / 2));
  // A few milliseconds at each end, always, so a cut never clicks.
  const click = Math.min(Math.round(0.005 * source.rate), Math.floor(length / 4));
  const out = channels.map((c) => {
    const result = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      let g = gain;
      const left = Math.max(fadeIn, click);
      const right = Math.max(fadeOut, click);
      if (i < left) g *= i / left;
      const fromEnd = length - 1 - i;
      if (fromEnd < right) g *= fromEnd / right;
      result[i] = gain === 1 && fadeIn === 0 && fadeOut === 0 && click === 0 ? c[i] : soften(c[i] * g);
    }
    return result;
  });
  return { channels: out, rate: source.rate };
}

/** Loudness of `columns` equal slices of the sound, 0 to 1, for drawing its shape. */
export function peaksOf(pcm: Pcm, columns: number): Float32Array {
  const length = pcm.channels[0]?.length ?? 0;
  const out = new Float32Array(columns);
  if (!length) return out;
  for (let col = 0; col < columns; col++) {
    const from = Math.floor((col / columns) * length);
    const to = Math.max(from + 1, Math.floor(((col + 1) / columns) * length));
    let peak = 0;
    for (const c of pcm.channels) for (let i = from; i < to && i < length; i++) peak = Math.max(peak, Math.abs(c[i]));
    out[col] = Math.min(1, peak);
  }
  return out;
}

/** The sound as a 16-bit WAV file. */
export function encodeWav(pcm: Pcm): Uint8Array {
  const channels = Math.max(1, pcm.channels.length);
  const length = pcm.channels[0]?.length ?? 0;
  const data = length * channels * 2;
  const out = new Uint8Array(44 + data);
  const view = new DataView(out.buffer);
  const text = (at: number, value: string) => [...value].forEach((ch, i) => (out[at + i] = ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + data, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, pcm.rate, true);
  view.setUint32(28, pcm.rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, data, true);
  let at = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const sample = Math.max(-1, Math.min(1, pcm.channels[ch][i]));
      view.setInt16(at, Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), true);
      at += 2;
    }
  }
  return out;
}

/** What each quality costs, in bits per second, per channel of sound. */
export const BITRATE: Record<SoundQuality, number> = { high: 128_000, balanced: 80_000, small: 40_000 };

/** A rough size of the finished file before it is really made, for showing something at once. */
export function estimateBytes(edit: SoundEdit, seconds: number, channels: number, rate: number): number {
  if (edit.format === 'wav') return 44 + Math.round(seconds * rate * channels * 2);
  return Math.round((seconds * BITRATE[edit.quality] * (edit.mono || channels === 1 ? 1 : 1.6)) / 8);
}

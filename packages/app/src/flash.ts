// Looks for rapid flashing, which can trigger seizures in some people (photosensitive epilepsy). The measure follows the
// web accessibility rule for a "general flash": the brightness of the picture swings by at least a tenth, down and up
// again, more than three times in one second. This is an estimate from the whole picture's average brightness, so it
// can miss a flash that covers only a corner and may flag a gentle pulse. It only ever warns.

export const FLASH_STEP = 0.1;
/** More flashes than this in any one second is flagged. */
export const FLASHES_PER_SECOND = 3;

export interface FlashReport {
  risky: boolean;
  /** The most flashes counted in any one second. */
  perSecond: number;
  /** Where that second starts, in milliseconds. */
  atMs: number;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/**
 * How bright a frame is, 0 (black) to 1 (white): the average relative luminance, see-through parts counted as middle
 * grey so a small sprite on nothing does not read as a full-screen flash. Samples a grid, not every pixel.
 */
export function frameLuminance(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): number {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20_000)));
  let total = 0;
  let count = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      const a = rgba[at + 3] / 255;
      const mix = (c: number) => LINEAR[Math.round(c * a + 128 * (1 - a))];
      total += 0.2126 * mix(rgba[at]) + 0.7152 * mix(rgba[at + 1]) + 0.0722 * mix(rgba[at + 2]);
      count++;
    }
  }
  return count ? total / count : 0;
}

/** The flashes in a run of frames, given each frame's brightness and how long it shows, in milliseconds. */
export function analyseFlashes(luminance: number[], delaysMs: number[]): FlashReport {
  // Each jump of a tenth or more is a step; a flash is a step one way and a step back. The darker side must be below 0.8.
  const steps: { at: number; up: boolean }[] = [];
  let clock = 0;
  for (let i = 1; i < luminance.length; i++) {
    clock += delaysMs[i - 1] ?? 0;
    const change = luminance[i] - luminance[i - 1];
    if (Math.abs(change) >= FLASH_STEP && Math.min(luminance[i], luminance[i - 1]) < 0.8) steps.push({ at: clock, up: change > 0 });
  }
  // Only steps that swing the other way count: a long fade up is not a flash.
  const swings = steps.filter((s, i) => i > 0 && s.up !== steps[i - 1].up);
  let best = 0;
  let bestAt = 0;
  for (let i = 0, j = 0; i < swings.length; i++) {
    while (swings[i].at - swings[j].at >= 1000) j++;
    // Two swings make one flash.
    const flashes = Math.floor((i - j + 1) / 2);
    if (flashes > best) {
      best = flashes;
      bestAt = swings[j].at;
    }
  }
  return { risky: best > FLASHES_PER_SECOND, perSecond: best, atMs: bestAt };
}

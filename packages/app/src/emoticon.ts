// Emoticons such as :-) are shown as soft rounded chips in the app (see .emoticon-chip), and drawn as a PNG for the
// places a picture is needed: grids' thumbnails, sync, and sending or making a sticker.

import { contrast, ensureContrast, mix, onColor } from './theme';

const MAX_WIDTH = 960;

/** Bumped when the drawing changes, so emoticons already in a library are redrawn from their text. */
export const EMOTICON_STYLE = 3;

export interface ChipLook {
  fill: string;
  ink: string;
  edge: string;
}

/**
 * Chip colours for the current theme: the panel colour tinted a little (10%) toward the accent, the theme's ink for the text
 * and the accent for the single thin edge. Every piece is held to WCAG contrast (text 7:1 on the chip, edge 3:1).
 * Falls back to a light chip when the page has no theme variables.
 */
export function chipLook(): ChipLook {
  const css = typeof document === 'undefined' ? undefined : getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => {
    const v = css?.getPropertyValue(name).trim();
    return v && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
  };
  const panel = read('--panel', '#ffffff');
  const fill = mix(panel, read('--cut', '#5b5fe8'), 0.1);
  const ink = chipInk(read('--ink', '#171a26'), fill);
  const edge = ensureContrast(read('--cut', '#5b5fe8'), [fill], 3);
  return { fill, ink, edge };
}

/** The theme's ink moved as little as it takes to reach 7:1 on the chip, or plain black or white when that is not enough. */
export function chipInk(ink: string, fill: string): string {
  const moved = ensureContrast(ink, [fill], 7);
  return contrast(moved, fill) >= 7 ? moved : onColor(fill);
}

/** True when the chip text reads on the chip. Exposed for tests. */
export const chipReadable = (look: ChipLook) => contrast(look.ink, look.fill) >= 7;

/**
 * A PNG of the text as a chip: one rounded pill, text centred, one thin edge, transparent outside.
 * `sticker` makes it a little bigger with a heavier edge, so it works as a sticker in a chat.
 */
export async function renderEmoticon(text: string, options: { sticker?: boolean; look?: ChipLook } = {}): Promise<Uint8Array> {
  const look = options.look ?? chipLook();
  const family = 'ui-monospace, "SF Mono", Menlo, Consolas, "Noto Sans Mono", monospace';
  const probe = document.createElement('canvas').getContext('2d')!;
  let size = 110;
  probe.font = `600 ${size}px ${family}`;
  const natural = probe.measureText(text).width;
  if (natural > MAX_WIDTH) size = Math.max(24, Math.floor((size * MAX_WIDTH) / natural));
  probe.font = `600 ${size}px ${family}`;
  const textWidth = Math.ceil(Math.min(MAX_WIDTH, probe.measureText(text).width));
  const edge = options.sticker ? Math.max(8, size / 9) : Math.max(4, size / 20);
  const pad = options.sticker ? size * 0.8 : size * 0.6;
  const margin = Math.ceil(edge) + (options.sticker ? 12 : 2);
  const pillWidth = Math.max(textWidth + pad * 2, size * 2);
  const pillHeight = Math.ceil(size * 1.9);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(pillWidth) + margin * 2;
  canvas.height = pillHeight + margin * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.beginPath();
  ctx.roundRect(margin, margin, pillWidth, pillHeight, pillHeight / 2);
  ctx.fillStyle = look.fill;
  ctx.fill();
  ctx.lineWidth = edge;
  ctx.strokeStyle = look.edge;
  ctx.stroke();
  ctx.font = `600 ${size}px ${family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = look.ink;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + size * 0.04, MAX_WIDTH);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('Couldn’t draw that emoticon');
  return new Uint8Array(await blob.arrayBuffer());
}

/** A few to start from, shown under the text box. */
export const EMOTICON_IDEAS = [':-)', ':D', ';-)', ':-P', ':-(', ":'(", '<3', 'XD', 'o_O', '¯\\_(ツ)_/¯', '(╯°□°)╯︵ ┻━┻', '(づ｡◕‿‿◕｡)づ'];

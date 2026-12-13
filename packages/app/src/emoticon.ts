// Draws an emoticon such as :-) as a PNG, so it has a picture in grids like every other item. The text itself is what gets pasted.

const MAX_WIDTH = 960;

/** Bumped when the drawing changes, so emoticons already in a library are redrawn from their text. */
export const EMOTICON_STYLE = 2;

/**
 * The look: sunny yellow letters inside ONE solid midnight-navy outline, on a transparent background.
 * Why: the picture is baked, but it is shown on any theme and pasted into any chat, light or dark. The outline is what
 * guarantees an edge on light backgrounds (navy on white is about 16:1) and the yellow fill is what stands out on dark
 * ones (yellow on near-black is about 13:1). Yellow against navy is about 12:1 and the two are near-complements, so the
 * letters pop without being harsh.
 */
export const EMOTICON_FILL = '#ffd84d';
export const EMOTICON_OUTLINE = '#1b1e3a';

/** A PNG of the text. */
export async function renderEmoticon(text: string): Promise<Uint8Array> {
  const probe = document.createElement('canvas').getContext('2d')!;
  const family = 'ui-monospace, "SF Mono", Menlo, Consolas, "Noto Sans Mono", monospace';
  let size = 120;
  probe.font = `700 ${size}px ${family}`;
  const natural = probe.measureText(text).width;
  if (natural > MAX_WIDTH) size = Math.max(24, Math.floor((size * MAX_WIDTH) / natural));
  probe.font = `700 ${size}px ${family}`;
  const width = Math.ceil(Math.min(MAX_WIDTH, probe.measureText(text).width)) + size;
  const height = Math.ceil(size * 1.9);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.font = `700 ${size}px ${family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(8, size / 6);
  ctx.strokeStyle = EMOTICON_OUTLINE;
  ctx.strokeText(text, width / 2, height / 2);
  ctx.fillStyle = EMOTICON_FILL;
  ctx.fillText(text, width / 2, height / 2);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('Couldn’t draw that emoticon');
  return new Uint8Array(await blob.arrayBuffer());
}

/** A few to start from, shown under the text box. */
export const EMOTICON_IDEAS = [':-)', ':D', ';-)', ':-P', ':-(', ":'(", '<3', 'XD', 'o_O', '¯\\_(ツ)_/¯', '(╯°□°)╯︵ ┻━┻', '(づ｡◕‿‿◕｡)づ'];

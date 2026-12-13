// Draws an emoticon such as :-) as a PNG, so it has a picture in grids like every other item. The text itself is what gets pasted.

const MAX_WIDTH = 960;

/** A PNG of the text: dark letters with a white outline, like the stickers around it, on a transparent background. */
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
  ctx.strokeStyle = '#ffffff';
  ctx.strokeText(text, width / 2, height / 2);
  ctx.fillStyle = '#20243a';
  ctx.fillText(text, width / 2, height / 2);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('Couldn’t draw that emoticon');
  return new Uint8Array(await blob.arrayBuffer());
}

/** A few to start from, shown under the text box. */
export const EMOTICON_IDEAS = [':-)', ':D', ';-)', ':-P', ':-(', ":'(", '<3', 'XD', 'o_O', '¯\\_(ツ)_/¯', '(╯°□°)╯︵ ┻━┻', '(づ｡◕‿‿◕｡)づ'];

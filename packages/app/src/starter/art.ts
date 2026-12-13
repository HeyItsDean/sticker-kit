// Draws the starter pack. Every picture is built here from plain shapes, so it is original, small and has no licence
// to carry. Stickers and animations are drawn as SVG, rasterised on a canvas, and given the same white edge the
// rest of the app's stickers have. Emoticons reuse the app's own text renderer.
import { renderEmoticon } from '../emoticon';
import { encodeGif } from '../gifedit';
import type { StarterItem } from './catalog';

const INK = '#2a1f4d';
const BODY = '#7c5cff';
const BODY_LIGHT = '#a48dff';
const CHEEK = '#ff8fb8';
const GOLD = '#ffc94a';
const RED = '#ff5d73';

/** The shared white sticker edge: blur the shape's outline, then harden it, so the edge is round and even. */
const EDGE = `<filter id="edge" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">
<feGaussianBlur in="SourceAlpha" stdDeviation="7" result="b"/>
<feComponentTransfer in="b" result="w"><feFuncA type="linear" slope="14"/></feComponentTransfer>
<feFlood flood-color="#fff"/><feComposite in2="w" operator="in" result="white"/>
<feMerge><feMergeNode in="white"/><feMergeNode in="SourceGraphic"/></feMerge>
</filter>`;

/** Wraps a drawing in an SVG with the sticker edge. `inner` is drawn on a 512 square, `transform` moves it for animation. */
function sticker(inner: string, transform = ''): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><defs>${EDGE}</defs>
<g filter="url(#edge)"><g transform="translate(20 20) scale(0.92)"><g transform="${transform}">${inner}</g></g></g></svg>`;
}

// The blob: the pack's little mascot.
const BODY_PATH = 'M256 62c112 0 186 78 186 190 0 118-72 192-186 192S70 370 70 252C70 140 144 62 256 62z';
const blobBody = `<path d="${BODY_PATH}" fill="${BODY}"/><path d="M130 130c30-36 70-52 112-54-50 20-82 52-98 100-8-16-12-32-14-46z" fill="${BODY_LIGHT}" opacity="0.65"/>
<ellipse cx="148" cy="290" rx="26" ry="16" fill="${CHEEK}" opacity="0.85"/><ellipse cx="364" cy="290" rx="26" ry="16" fill="${CHEEK}" opacity="0.85"/>`;

const eye = (x: number, y = 232) => `<ellipse cx="${x}" cy="${y}" rx="17" ry="25" fill="${INK}"/><circle cx="${x + 6}" cy="${y - 10}" r="7" fill="#fff"/>`;
const smile = `<path d="M206 300q50 46 100 0" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round"/>`;
const heart = (cx: number, cy: number, s: number, fill = RED) =>
  `<path transform="translate(${cx} ${cy}) scale(${s})" d="M0 36C-48 6-56-28-30-42c16-8 28 0 30 12 2-12 14-20 30-12 26 14 18 48-30 78z" fill="${fill}"/>`;
const star = (cx: number, cy: number, r: number, fill = GOLD, rot = 0) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const rr = i % 2 ? r * 0.45 : r;
    const ang = (Math.PI / 5) * i - Math.PI / 2 + (rot * Math.PI) / 180;
    return `${(cx + rr * Math.cos(ang)).toFixed(1)},${(cy + rr * Math.sin(ang)).toFixed(1)}`;
  });
  return `<polygon points="${pts.join(' ')}" fill="${fill}" stroke="#e8a317" stroke-width="6" stroke-linejoin="round"/>`;
};

const FACES: Record<string, string> = {
  happy: `${eye(196)}${eye(316)}${smile}`,
  wink: `${eye(196)}<path d="M296 238q20-24 40 0" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round"/>${smile}`,
  love: `${heart(196, 210, 0.9)}${heart(316, 210, 0.9)}${smile}`,
  cool: `<rect x="140" y="204" width="100" height="62" rx="22" fill="${INK}"/><rect x="272" y="204" width="100" height="62" rx="22" fill="${INK}"/><path d="M240 226h32" stroke="${INK}" stroke-width="10"/>
<path d="M156 218l36-4M288 218l36-4" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity="0.6"/>${smile}`,
  sleepy: `<path d="M168 236q28 22 56 0M288 236q28 22 56 0" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round"/><ellipse cx="256" cy="308" rx="20" ry="16" fill="${INK}"/>
<path d="M380 120h44l-44 50h44M420 70h30l-30 34h30" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`,
  shock: `<circle cx="196" cy="228" r="30" fill="#fff" stroke="${INK}" stroke-width="8"/><circle cx="196" cy="228" r="11" fill="${INK}"/><circle cx="316" cy="228" r="30" fill="#fff" stroke="${INK}" stroke-width="8"/><circle cx="316" cy="228" r="11" fill="${INK}"/>
<ellipse cx="256" cy="316" rx="22" ry="30" fill="${INK}"/>`,
  stars: `${star(196, 230, 34, GOLD)}${star(316, 230, 34, GOLD)}${smile}`,
};

const blob = (face: keyof typeof FACES, extra = '') => `${blobBody}${FACES[face]}${extra}`;

const EXTRAS: Record<string, string> = {
  painter: `<path d="M110 150c24-60 100-86 170-70" fill="none" stroke="#ff7a59" stroke-width="30" stroke-linecap="round"/><path d="M96 150c0-30 30-50 70-50 4 40-26 64-70 50z" fill="#ff7a59"/>
<rect x="380" y="290" width="22" height="130" rx="9" transform="rotate(24 391 355)" fill="#c98a4b"/><path d="M372 270l54 26-10 30-60-26z" fill="#3ecf8e"/>`,
  mail: `<g transform="rotate(-8 256 400)"><rect x="150" y="360" width="212" height="130" rx="14" fill="#fff" stroke="${INK}" stroke-width="10"/><path d="M156 368l100 66 100-66" fill="none" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/>${heart(256, 410, 0.42)}</g>`,
  crown: `<path d="M150 90l36 46 70-72 70 72 36-46 6 86H144z" fill="${GOLD}" stroke="#e8a317" stroke-width="8" stroke-linejoin="round"/><circle cx="186" cy="124" r="9" fill="${RED}"/><circle cx="256" cy="106" r="10" fill="#3ecf8e"/><circle cx="326" cy="124" r="9" fill="#4aa8ff"/>`,
  parcel: `<g transform="rotate(6 256 410)"><rect x="150" y="354" width="212" height="136" rx="10" fill="#d9a066" stroke="${INK}" stroke-width="10"/><path d="M256 354v136M150 410h212" stroke="#fff" stroke-width="16"/><path d="M256 354c-30-40-70-10-40 4zM256 354c30-40 70-10 40 4z" fill="#fff" stroke="${INK}" stroke-width="6"/></g>`,
  wizard: `<path d="M256-10l-96 150h192z" transform="translate(0 20)" fill="#4a3aa8" stroke="${INK}" stroke-width="8" stroke-linejoin="round"/><ellipse cx="256" cy="170" rx="132" ry="26" fill="#4a3aa8" stroke="${INK}" stroke-width="8"/>${star(256, 100, 20)}
<path d="M420 330l40-40M430 300l12 24 24 12-24 12-12 24-12-24-24-12 24-12z" stroke="${GOLD}" stroke-width="10" stroke-linecap="round" fill="${GOLD}"/>`,
  globe: `<g transform="translate(366 370)"><circle r="68" fill="#4aa8ff" stroke="${INK}" stroke-width="10"/><path d="M-40-30c20-20 40-4 50-24 10 24 36 18 38 44-30 10-20 40-44 52-8-26-30-22-42-44z" fill="#3ecf8e" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/></g>`,
  trophy: `<g transform="translate(256 430)"><path d="M-54-90h108c0 60-20 90-54 96-34-6-54-36-54-96z" fill="${GOLD}" stroke="#e8a317" stroke-width="8"/><path d="M-54-72h-26c0 30 14 44 34 46M54-72h26c0 30-14 44-34 46" fill="none" stroke="#e8a317" stroke-width="8"/><rect x="-14" y="6" width="28" height="30" fill="${GOLD}" stroke="#e8a317" stroke-width="6"/><rect x="-44" y="34" width="88" height="22" rx="6" fill="#e8a317"/></g>`,
};

/** What the sticker for an item looks like, at animation moment `t` (0 to 1, only used by animations). */
export function starterSvg(id: string, t = 0): string {
  const wave = Math.sin(t * Math.PI * 2);
  const hop = Math.abs(Math.sin(t * Math.PI));
  switch (id) {
    case 'blob-happy': return sticker(blob('happy'));
    case 'blob-wink': return sticker(blob('wink'));
    case 'blob-love': return sticker(blob('love'));
    case 'blob-cool': return sticker(blob('cool'));
    case 'blob-sleepy': return sticker(blob('sleepy'));
    case 'blob-shock': return sticker(blob('shock'));
    case 'blob-star-eyes': return sticker(blob('stars'));
    case 'blob-painter': return sticker(blob('happy', EXTRAS.painter));
    case 'blob-mail': return sticker(blob('wink', EXTRAS.mail));
    case 'blob-crown': return sticker(blob('happy', EXTRAS.crown));
    case 'blob-parcel': return sticker(blob('happy', EXTRAS.parcel));
    case 'blob-wizard': return sticker(blob('wink', EXTRAS.wizard));
    case 'blob-globe': return sticker(blob('happy', EXTRAS.globe));
    case 'blob-trophy': return sticker(blob('stars', EXTRAS.trophy));
    case 'heart': return sticker(heart(256, 230, 5.2));
    case 'star': return sticker(star(256, 262, 200));
    // Animations: the same drawings, moved a little for each frame.
    case 'blob-bounce': {
      const y = -hop * 70;
      const sx = 1 + (1 - hop) * 0.12;
      const sy = 1 - (1 - hop) * 0.12;
      return sticker(blob('happy'), `translate(${256 - 256 * sx} ${(1 - sy) * 440 + y}) scale(${sx} ${sy})`);
    }
    case 'heart-pulse': {
      const k = 1 + 0.16 * Math.max(0, Math.sin(t * Math.PI * 4)) ;
      return sticker(heart(256, 230, 4.6 * k));
    }
    case 'star-spin': return sticker(star(256, 262, 190, GOLD, t * 72));
    case 'blob-wave': {
      const hand = `<g transform="translate(430 250) rotate(${wave * 28})"><rect x="-16" y="-70" width="32" height="84" rx="16" fill="${BODY}" stroke="${INK}" stroke-width="0"/><circle cy="-76" r="28" fill="${BODY}"/></g>`;
      return sticker(blob('happy') + hand, 'translate(-20 0)');
    }
    case 'pack-sparkle': {
      const s1 = 0.6 + 0.4 * Math.abs(wave);
      const s2 = 0.6 + 0.4 * Math.abs(Math.cos(t * Math.PI * 2));
      const pack = `<rect x="150" y="150" width="212" height="260" rx="22" fill="#5b3fd6" stroke="${INK}" stroke-width="10"/><path d="M150 210h212" stroke="${GOLD}" stroke-width="14"/>${star(256, 320, 46)}`;
      return sticker(`${pack}<g transform="translate(130 130) scale(${s1}) translate(-130 -130)">${star(130, 130, 40, '#fff')}</g><g transform="translate(396 200) scale(${s2}) translate(-396 -200)">${star(396, 200, 34, '#fff')}</g>`);
    }
    case 'blob-dance': {
      const lean = wave * 12;
      const y = -Math.abs(wave) * 24;
      return sticker(blob('stars'), `translate(0 ${y}) rotate(${lean} 256 440)`);
    }
    default: return sticker(blob('happy'));
  }
}

const FRAMES = 16;
const FRAME_DELAY = 6; // in 1/100 s
const ANIMATED_SIZE = 256;

function loadSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Couldn’t draw a starter picture'));
    };
    img.src = url;
  });
}

async function draw(svg: string, size: number): Promise<HTMLCanvasElement> {
  const img = await loadSvg(svg);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.getContext('2d')!.drawImage(img, 0, 0, size, size);
  return canvas;
}

/** The picture bytes for an item: a PNG for stickers and emoticons, a looping GIF for animations. */
export async function renderStarter(item: StarterItem): Promise<{ bytes: Uint8Array; ext: 'png' | 'gif' }> {
  if (item.kind === 'emoticons') return { bytes: await renderEmoticon(item.text ?? item.name), ext: 'png' };
  if (item.kind === 'gifs') {
    const frames: { rgba: Uint8ClampedArray; delay: number }[] = [];
    for (let i = 0; i < FRAMES; i++) {
      const canvas = await draw(starterSvg(item.id, i / FRAMES), ANIMATED_SIZE);
      frames.push({ rgba: canvas.getContext('2d')!.getImageData(0, 0, ANIMATED_SIZE, ANIMATED_SIZE).data, delay: FRAME_DELAY });
    }
    return { bytes: encodeGif(frames, ANIMATED_SIZE, ANIMATED_SIZE, 0), ext: 'gif' };
  }
  const canvas = await draw(starterSvg(item.id), 512);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('Couldn’t draw a starter picture');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: 'png' };
}

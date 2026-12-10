// SVG pictures become stickers by being drawn once into a transparent PNG. The file is never put into the page.
//
// Two layers of safety. First the text is rebuilt from an allow-list: only drawing elements and attributes survive, and
// scripts, foreignObject, event handlers, outside links, entities and style rules that fetch things are all dropped.
// Then the clean copy is drawn through an <img> element, where browsers run no script and load nothing from outside.
// Either layer alone would be enough for most files; both together is what makes a hostile file harmless.

export const SVG_MAX_BYTES = 2 * 1024 * 1024;
export const SVG_MAX_ELEMENTS = 20_000;
export const SVG_SIZES = [512, 1024, 2048] as const;
export type SvgSize = (typeof SVG_SIZES)[number];

export class SvgError extends Error {}

const ELEMENTS = new Set(
  ('svg g defs path rect circle ellipse line polyline polygon text tspan textPath linearGradient radialGradient stop clipPath mask use symbol ' +
    'title desc pattern marker image style filter feBlend feColorMatrix feComponentTransfer feComposite feFlood feGaussianBlur feMerge feMergeNode ' +
    'feMorphology feOffset feDropShadow feFuncR feFuncG feFuncB feFuncA feTurbulence feDisplacementMap feImage feTile feConvolveMatrix').split(' ').map((n) => n.toLowerCase()),
);

const SAFE_DATA = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]*$/i;
const BAD_STYLE = /@import|expression\s*\(|javascript:|behaviou?r\s*:|-moz-binding|url\(\s*(?!['"]?#)/i;

/** A link is kept only when it points inside the drawing, or is a small inline picture on an <image>. */
function safeLink(value: string, element: string): boolean {
  const v = value.trim();
  if (v.startsWith('#')) return true;
  return (element === 'image' || element === 'feimage') && SAFE_DATA.test(v);
}

function cleanAttribute(element: string, name: string, value: string): string | null {
  const key = name.toLowerCase();
  if (key.startsWith('on')) return null;
  if (key === 'href' || key === 'xlink:href') return safeLink(value, element) ? value : null;
  if (key === 'style') return BAD_STYLE.test(value) ? null : value;
  if (key === 'src' || key === 'action' || key === 'formaction' || key === 'target') return null;
  if (/javascript:|data:text|<script/i.test(value)) return null;
  // Presentation attributes that take a reference (fill, filter, clip-path, mask...) may only point inside.
  if (/url\(/i.test(value) && BAD_STYLE.test(value)) return null;
  if (!/^[a-z_][\w:.-]*$/i.test(name)) return null;
  return value;
}

const escapeAttr = (v: string) => v.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escapeText = (v: string) => v.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;');

const TOKEN = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w:.-]*)\s*>|<([a-zA-Z][\w:.-]*)((?:\s+[^\s=>/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|[^<]+/gy;
const ATTRIBUTE = /([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;

/**
 * A clean copy of the drawing, or an SvgError saying why it was refused.
 * Anything not on the allow-list is removed with everything inside it.
 */
export function sanitizeSvg(input: Uint8Array | string): string {
  if (typeof input !== 'string' && input.length > SVG_MAX_BYTES) throw new SvgError('Larger than 2 MB');
  let text = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  text = text.replace(/^﻿/, '');
  if (text.length > SVG_MAX_BYTES) throw new SvgError('Larger than 2 MB');
  // The prolog is allowed, a DOCTYPE is not: it is where entity tricks live. CDATA is refused, not unwrapped.
  text = text.replace(/^\s*<\?xml[^>]*\?>/i, '');
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[|<\?/i.test(text)) throw new SvgError('Uses features that aren’t allowed in a safe SVG');

  const out: string[] = [];
  const open: { name: string; kept: boolean }[] = [];
  let skipDepth = 0; // inside an element that is being dropped
  let elements = 0;
  let sawRoot = false;
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < text.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) throw new SvgError('Not a well-formed SVG');
    at = TOKEN.lastIndex;
    const [whole, closing, opening, attrs, selfClose] = m;
    if (whole.startsWith('<!--')) continue;
    if (closing) {
      const top = open.pop();
      if (!top || top.name !== closing.toLowerCase()) throw new SvgError('Not a well-formed SVG');
      if (top.kept) out.push(`</${closing}>`);
      else skipDepth--;
      continue;
    }
    if (opening) {
      const name = opening.toLowerCase().replace(/^svg:/, '');
      if (++elements > SVG_MAX_ELEMENTS) throw new SvgError('Too complicated (over 20,000 shapes)');
      if (!sawRoot) {
        if (name !== 'svg') throw new SvgError('Not an SVG');
        sawRoot = true;
      } else if (open.length === 0) throw new SvgError('Not a well-formed SVG');
      const keep = skipDepth === 0 && ELEMENTS.has(name);
      if (!selfClose) open.push({ name: opening.toLowerCase(), kept: keep });
      if (!keep) {
        if (!selfClose) skipDepth++;
        continue;
      }
      let rebuilt = '';
      for (const a of (attrs ?? '').matchAll(ATTRIBUTE)) {
        const value = a[2] ?? a[3] ?? '';
        const clean = cleanAttribute(name, a[1], value);
        if (clean !== null) rebuilt += ` ${a[1]}="${escapeAttr(clean)}"`;
      }
      if (name === 'svg' && open.length <= 1 && !/\sxmlns=/.test(rebuilt)) rebuilt += ' xmlns="http://www.w3.org/2000/svg"';
      out.push(`<${opening}${rebuilt}${selfClose ? '/' : ''}>`);
      continue;
    }
    // Text between tags. Inside a <style> it must not fetch anything.
    if (skipDepth === 0) {
      const inside = open[open.length - 1]?.name;
      if (inside === 'style' && BAD_STYLE.test(whole)) throw new SvgError('Style rules that load other files aren’t allowed');
      out.push(escapeText(whole));
    }
  }
  if (!sawRoot || open.length) throw new SvgError('Not a well-formed SVG');
  return out.join('');
}

/** The drawing's natural size, from width/height or the viewBox. Falls back to a square. */
export function naturalSize(svg: string): { width: number; height: number } {
  const root = svg.match(/<svg\b[^>]*>/i)?.[0] ?? '';
  const num = (name: string) => {
    const v = root.match(new RegExp(`\\s${name}="([\\d.]+)(?:px)?"`, 'i'))?.[1];
    return v ? Number(v) : 0;
  };
  let width = num('width');
  let height = num('height');
  if (!width || !height) {
    const box = root.match(/\sviewBox="([^"]*)"/i)?.[1].trim().split(/[\s,]+/).map(Number);
    if (box && box.length === 4 && box[2] > 0 && box[3] > 0) [width, height] = [box[2], box[3]];
  }
  return width > 0 && height > 0 ? { width, height } : { width: 1, height: 1 };
}

/** The output size: the longest side becomes `master`, the shape is kept. */
export function fitMaster(width: number, height: number, master: number): { width: number; height: number } {
  const scale = master / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Draws a clean SVG into a transparent PNG with its longest side at `master` pixels. Browser only. */
export async function rasterizeSvg(svg: string, master: number = 1024): Promise<Uint8Array> {
  const natural = naturalSize(svg);
  const { width, height } = fitMaster(natural.width, natural.height, master);
  // Give the root an explicit size so the browser draws it at exactly the master size, whatever the file said.
  const sized = svg.replace(/<svg\b([^>]*)>/i, (_, attrs: string) => {
    const withBox = /\sviewBox=/i.test(attrs) ? attrs : `${attrs} viewBox="0 0 ${natural.width} ${natural.height}"`;
    return `<svg${withBox.replace(/\s(width|height)="[^"]*"/gi, '')} width="${width}" height="${height}">`;
  });
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new SvgError('The browser couldn’t draw this SVG');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new SvgError('The browser couldn’t draw this SVG');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

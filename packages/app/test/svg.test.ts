import { describe, expect, it } from 'vitest';
import { SvgError, fitMaster, naturalSize, sanitizeSvg } from '../src/svg/svg';
import { specialKind } from '../src/importSpecial';

const wrap = (inner: string, attrs = 'viewBox="0 0 100 50"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`;

describe('SVG cleaning', () => {
  it('keeps plain drawing', () => {
    const out = sanitizeSvg(wrap('<g><rect x="1" y="2" width="3" height="4" fill="#f00"/><circle cx="5" cy="5" r="2"/></g>'));
    expect(out).toContain('<rect x="1"');
    expect(out).toContain('<circle');
  });

  it('removes scripts, foreignObject and everything inside them', () => {
    const out = sanitizeSvg(wrap('<script>alert(1)</script><foreignObject><div><b>hi</b></div></foreignObject><rect width="1" height="1"/>'));
    expect(out).not.toMatch(/script|foreignObject|alert|<div/i);
    expect(out).toContain('<rect');
  });

  it('removes event handlers, outside links and javascript urls', () => {
    const out = sanitizeSvg(
      wrap('<rect onload="x()" onclick="y()" width="1" height="1" style="fill:url(http://evil/a.svg#x)"/><use href="http://evil/x.svg#a"/><use xlink:href="#ok"/><a href="javascript:1"><rect width="1" height="1"/></a>'),
    );
    expect(out).not.toMatch(/onload|onclick|evil|javascript/i);
    expect(out).toContain('href="#ok"');
    expect(out).not.toContain('<a ');
  });

  it('allows inline pictures only', () => {
    expect(sanitizeSvg(wrap('<image href="data:image/png;base64,AAAA" width="1" height="1"/>'))).toContain('data:image/png');
    expect(sanitizeSvg(wrap('<image href="https://x.test/a.png" width="1" height="1"/>'))).not.toContain('x.test');
    expect(sanitizeSvg(wrap('<image href="data:image/svg+xml;base64,AAAA"/>'))).not.toContain('data:');
  });

  it('refuses entities, doctypes, cdata and processing instructions', () => {
    expect(() => sanitizeSvg('<!DOCTYPE svg [<!ENTITY a "b">]>' + wrap(''))).toThrow(SvgError);
    expect(() => sanitizeSvg(wrap('<style><![CDATA[a{}]]></style>'))).toThrow(SvgError);
    expect(() => sanitizeSvg(wrap('<?php x ?>'))).toThrow(SvgError);
  });

  it('refuses style rules that fetch files', () => {
    expect(() => sanitizeSvg(wrap('<style>@import url(http://evil/x.css);</style>'))).toThrow(SvgError);
    expect(() => sanitizeSvg(wrap('<style>.a{background:url(http://evil/x.png)}</style>'))).toThrow(SvgError);
    expect(sanitizeSvg(wrap('<style>.a{fill:url(#g)}</style>'))).toContain('url(#g)');
  });

  it('refuses things that are not an SVG or not well formed', () => {
    expect(() => sanitizeSvg('<html><body/></html>')).toThrow(SvgError);
    expect(() => sanitizeSvg('<svg><g></svg>')).toThrow(SvgError);
    expect(() => sanitizeSvg('hello')).toThrow(SvgError);
  });

  it('enforces size and shape limits', () => {
    expect(() => sanitizeSvg(new Uint8Array(2 * 1024 * 1024 + 1))).toThrow(/2 MB/);
    expect(() => sanitizeSvg(wrap('<rect/>'.repeat(20_001)))).toThrow(/Too complicated/);
  });

  it('escapes odd characters in attribute values', () => {
    const out = sanitizeSvg(wrap(`<text id='a"b'>x &amp; y</text>`));
    expect(out).toContain('id="a&quot;b"');
    expect(out).toContain('x &amp; y');
  });

  it('adds the namespace when missing', () => {
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"></svg>')).toContain('xmlns="http://www.w3.org/2000/svg"');
  });
});

describe('SVG size', () => {
  it('reads width/height, then viewBox, then falls back', () => {
    expect(naturalSize('<svg width="200" height="100px">')).toEqual({ width: 200, height: 100 });
    expect(naturalSize('<svg viewBox="0 0 64 32">')).toEqual({ width: 64, height: 32 });
    expect(naturalSize('<svg>')).toEqual({ width: 1, height: 1 });
  });
  it('fits the longest side to the master size', () => {
    expect(fitMaster(200, 100, 1024)).toEqual({ width: 1024, height: 512 });
    expect(fitMaster(10, 40, 512)).toEqual({ width: 128, height: 512 });
  });
  it('is recognised by file name only', () => {
    expect(specialKind('cat.SVG', new Uint8Array(8))).toBe('svg');
    expect(specialKind('cat.png', new Uint8Array(8))).toBeNull();
  });
});

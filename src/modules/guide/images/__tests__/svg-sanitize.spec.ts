import { isSvgDocument, sanitizeSvg } from '../svg-sanitize.util';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

const clean = (svg: string): string | undefined => sanitizeSvg(Buffer.from(svg, 'utf-8'))?.toString('utf-8');

describe('isSvgDocument (FDPG-6, FDPG-28)', () => {
  it.each([
    ['a plain SVG', `<svg ${NS} viewBox="0 0 10 10"><rect width="5" height="5"/></svg>`],
    ['an SVG with an XML declaration', `<?xml version="1.0" encoding="UTF-8"?>\n<svg ${NS}></svg>`],
    ['an SVG with a byte order mark', `﻿<svg ${NS}></svg>`],
    ['an SVG with a comment before the root', `<!-- drawn by hand --><svg ${NS}></svg>`],
  ])('accepts %s', (_name, svg) => {
    expect(isSvgDocument(Buffer.from(svg, 'utf-8'))).toBe(true);
  });

  it.each([
    ['text that is not XML', 'this is not a picture'],
    ['broken XML', `<svg ${NS}><rect></svg>`],
    ['XML with another root element', '<html><body/></html>'],
    ['two root elements', `<svg ${NS}></svg><svg ${NS}></svg>`],
    ['a document type declaration', `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg ${NS}>&x;</svg>`],
    ['bytes that are not UTF-8', Buffer.from([0x3c, 0x73, 0x76, 0x67, 0xff, 0xfe, 0x3e])],
    ['an empty file', ''],
  ])('refuses %s', (_name, content) => {
    expect(isSvgDocument(typeof content === 'string' ? Buffer.from(content, 'utf-8') : content)).toBe(false);
  });

  it('refuses a missing buffer', () => {
    expect(isSvgDocument(undefined)).toBe(false);
    expect(isSvgDocument(null)).toBe(false);
  });
});

describe('sanitizeSvg (FDPG-6, FDPG-28)', () => {
  it('keeps a harmless drawing as it is, apart from the XML declaration and comments', () => {
    const result = clean(
      `<?xml version="1.0"?><!-- c --><svg ${NS} ${XLINK} viewBox="0 0 100 50" width="100" height="50">` +
        '<defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#fff"/></linearGradient></defs>' +
        '<g transform="translate(1 2)"><rect width="10" height="10" fill="url(#g)" style="stroke: #000"/>' +
        '<use xlink:href="#g"/><text x="1" y="9" font-family="Arial">A &amp; B &lt; C</text></g></svg>',
    );
    expect(result).toContain('viewBox="0 0 100 50"');
    expect(result).toContain('<linearGradient id="g" x1="0" x2="1">');
    expect(result).toContain('fill="url(#g)"');
    // The sanitizer writes inline styles back in its own spacing.
    expect(result).toContain('style="stroke:#000"');
    expect(result).toContain('xlink:href="#g"');
    expect(result).toContain('A &amp; B &lt; C');
    expect(result).not.toContain('<!--');
    expect(result).not.toContain('<?xml');
    expect(isSvgDocument(Buffer.from(result))).toBe(true);
  });

  it.each(['script', 'foreignObject', 'iframe', 'embed', 'object'])(
    'removes <%s> together with its content',
    (element) => {
      const result = clean(`<svg ${NS}><${element}><rect id="inside"/>alert(1)</${element}><circle r="1"/></svg>`);
      expect(result).not.toContain(`<${element}`);
      expect(result).not.toContain('inside');
      expect(result).not.toContain('alert');
      expect(result).toContain('<circle r="1">');
    },
  );

  it('removes a script written as CDATA', () => {
    const result = clean(`<svg ${NS}><script><![CDATA[alert(1)]]></script></svg>`);
    expect(result).not.toContain('alert');
  });

  it('removes every on* attribute', () => {
    const result = clean(
      `<svg ${NS} onload="alert(1)"><rect onclick="alert(2)" onmouseover="alert(3)" ONFOCUS="x" width="1"/></svg>`,
    );
    expect(result).not.toMatch(/\bon\w+=/i);
    expect(result).not.toContain('alert');
    expect(result).toContain('width="1"');
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['javascript: with spaces and case', ' JaVa\tScRiPt:alert(1)'],
    ['javascript: as character references', '&#106;avascript:alert(1)'],
    ['data:', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='],
    ['an external address', 'https://example.org/x.svg#a'],
    ['a relative address', 'other.svg#a'],
    ['a protocol-relative address', '//example.org/x.svg'],
  ])('removes an href with %s and keeps #fragment references', (_name, target) => {
    const result = clean(
      `<svg ${NS} ${XLINK}><use href="${target}"/><use xlink:href="${target}"/><use href="#ok"/></svg>`,
    );
    expect(result).toContain('<use href="#ok">');
    expect(result).not.toMatch(/javascript|data:|example\.org|other\.svg/i);
    expect(result.match(/href=/g)).toHaveLength(1);
  });

  it('removes url() values that do not point to a #fragment', () => {
    const result = clean(
      `<svg ${NS}><rect fill="url(https://example.org/p.svg#g)" stroke="url('#ok')"` +
        ` filter="url(data:image/svg+xml,x)" style="fill: url(//example.org/x)"/></svg>`,
    );
    expect(result).not.toContain('example.org');
    expect(result).not.toContain('data:');
    expect(result).toContain(`stroke="url('#ok')"`);
  });

  it('removes a value whose address is written as character references', () => {
    const result = clean(
      `<svg ${NS}><rect fill="&#100;ata:x" stroke="&#x75;rl(https://example.org/x)" width="1"/></svg>`,
    );
    expect(result).not.toMatch(/data:|example\.org|fill=|stroke=/);
    expect(result).toContain('width="1"');
  });

  it('removes values written with CSS escapes, which could hide an address', () => {
    const result = clean(`<svg ${NS}><rect style="fill: u\\72l(https://example.org/x)" width="1"/></svg>`);
    expect(result).not.toContain('example.org');
    expect(result).toContain('width="1"');
  });

  it.each([
    ['@import', '@import "https://example.org/a.css";'],
    ['url()', '.a { fill: url(https://example.org/x) }'],
    ['url() to a fragment', '.a { fill: url(#g) }'],
    ['expression()', '.a { width: expression(alert(1)) }'],
    ['a CSS escape', '.a { fill: u\\72l(x) }'],
  ])('removes a <style> that uses %s', (_name, css) => {
    const result = clean(`<svg ${NS}><style>${css}</style><rect width="1"/></svg>`);
    expect(result).not.toContain('<style');
    expect(result).toContain('<rect width="1">');
  });

  it('keeps a <style> with plain rules', () => {
    expect(clean(`<svg ${NS}><style>.a { fill: red; stroke-width: 2 }</style></svg>`)).toContain(
      '<style>.a { fill: red; stroke-width: 2 }</style>',
    );
  });

  it('removes external pictures, animation and links but keeps what a link wraps', () => {
    const result = clean(
      `<svg ${NS}><image href="https://example.org/p.png"/><set attributeName="href" to="javascript:alert(1)"/>` +
        '<animate attributeName="fill" values="red"/><a href="https://example.org"><text>label</text></a></svg>',
    );
    expect(result).not.toMatch(/<image|<set|<animate|<a\b|example\.org|javascript/);
    expect(result).toContain('<text>label</text>');
  });

  it('removes processing instructions that load a style sheet', () => {
    const result = clean(`<?xml-stylesheet href="https://example.org/a.css"?><svg ${NS}></svg>`);
    expect(result).not.toContain('example.org');
  });

  it.each([
    ['a file that is not XML', 'not a picture'],
    ['broken XML', `<svg ${NS}><rect></svg>`],
    ['an HTML page', '<html><script>alert(1)</script></html>'],
    ['a document type declaration', `<!DOCTYPE svg [<!ENTITY e SYSTEM "file:///etc/passwd">]><svg ${NS}>&e;</svg>`],
  ])('refuses %s', (_name, content) => {
    expect(clean(content)).toBeUndefined();
  });
});

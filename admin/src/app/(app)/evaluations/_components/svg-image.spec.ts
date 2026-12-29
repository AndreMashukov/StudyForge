// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { serializeMermaidSvg } from './svg-image';

describe('Mermaid preview SVG serialization', () => {
  it('serializes HTML-style foreignObject line breaks and xlink attributes as XML', () => {
    const markup =
      '<svg xmlns="http://www.w3.org/2000/svg"><a xlink:href="#"><foreignObject width="100" height="40"><div xmlns="http://www.w3.org/1999/xhtml">First line<br>Second line</div></foreignObject></a></svg>';
    const xml = serializeMermaidSvg(markup);
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(
      doc
        .querySelector('a')
        ?.getAttributeNS('http://www.w3.org/1999/xlink', 'href'),
    ).toBe('#');
    expect(
      doc.getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'br'),
    ).toHaveLength(1);
  });
  it('gives the image the natural size of its diagram', () => {
    const xml = serializeMermaidSvg(
      '<svg width="100%" style="max-width: 640px" viewBox="-50 -10 640 80"></svg>',
    );
    const svg = new DOMParser().parseFromString(
      xml,
      'image/svg+xml',
    ).documentElement;
    expect(svg.getAttribute('width')).toBe('640');
    expect(svg.getAttribute('height')).toBe('80');
  });
  it('rejects markup without an SVG element', () => {
    expect(() => serializeMermaidSvg('<div>error</div>')).toThrow(
      'Mermaid did not return an SVG',
    );
  });
});

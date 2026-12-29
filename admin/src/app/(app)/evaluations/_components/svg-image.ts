/** Mermaid returns HTML-style SVG markup. Serialize its parsed SVG as standalone XML. */
export function serializeMermaidSvg(markup: string): string {
  const svg = new DOMParser()
    .parseFromString(markup, 'text/html')
    .querySelector('svg');
  if (!svg) throw new Error('Mermaid did not return an SVG');

  // Mermaid sizes its SVG to fill the page. As an image it needs its natural size.
  const [, , width, height] = svg.getAttribute('viewBox')?.split(/\s+/) ?? [];
  if (width && height) {
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
  }

  // HTML inside foreignObject can have literal, non-namespaced xmlns attributes.
  // XMLSerializer adds the correct namespace declarations from the DOM itself.
  for (const element of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    for (const attribute of Array.from(element.attributes)) {
      if (
        attribute.namespaceURI === null &&
        (attribute.name === 'xmlns' || attribute.name.startsWith('xmlns:'))
      ) {
        element.removeAttributeNode(attribute);
      }
    }
  }
  return new XMLSerializer().serializeToString(svg);
}

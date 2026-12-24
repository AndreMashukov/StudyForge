import { restoreMermaidFullLabels } from '../mermaid/apply-mermaid-label-tooltips';

const ASSOCIATION =
  /\b(?:matches?|matching|pair\w*|compar\w*|associat\w*|mappings?|relationships?)\b/i;
const DIRECTION =
  /\b(?:arrows?|directed|direction\w*|order\w*|flow\w*|sequen\w*|paths?|steps?|process\w*|sends?|receives?|routes?|calls?|depends?|inputs?|outputs?|transition\w*|before|after|from\b.*\bto)\b/i;
const NODE = /^(\w+)(?:\[(?:"([^"]+)"|([^"[\]]+))\])?$/;

/** Compare simple association diagrams whose edges connect concepts to attributes. */
export function diagramQuizAssociationSignature(
  stem: string,
  diagram: string,
  isStyleDirective: (line: string) => boolean,
): string | undefined {
  if (!ASSOCIATION.test(stem) || DIRECTION.test(stem)) return undefined;

  const [header, ...lines] = restoreMermaidFullLabels(diagram)
    .trim()
    .split('\n');
  if (!/^(flowchart|graph)\s+(TD|TB|BT|RL|LR)\s*$/i.test(header))
    return undefined;

  const labels = new Map<string, string>();
  const sources = new Set<string>();
  const targets = new Set<string>();
  const edges: [string, string][] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || isStyleDirective(line)) continue;
    const parts = line.split('-->');
    if (parts.length !== 2) return undefined;
    const from = NODE.exec(parts[0].trim());
    const to = NODE.exec(parts[1].trim());
    if (!from || !to) return undefined;
    for (const [, id, quoted, unquoted] of [from, to]) {
      const label = quoted ?? unquoted;
      if (!label) continue;
      const normalized = label.trim().replace(/\s+/g, ' ').toLowerCase();
      if (labels.has(id) && labels.get(id) !== normalized) return undefined;
      labels.set(id, normalized);
    }
    sources.add(from[1]);
    targets.add(to[1]);
    edges.push([from[1], to[1]]);
  }
  if (edges.length < 2 || [...sources].some((node) => targets.has(node)))
    return undefined;
  if ([...sources, ...targets].some((node) => !labels.has(node)))
    return undefined;
  return JSON.stringify(
    edges
      .map((edge) =>
        edge
          .map((node) => labels.get(node))
          .sort()
          .join('\0'),
      )
      .sort(),
  );
}

export function findDecorativeOptionOutlier(
  diagrams: readonly string[],
): number {
  const signatures = diagrams.map((diagram) => {
    const expanded = restoreMermaidFullLabels(diagram);
    const decorationCount =
      expanded.match(/[\p{Extended_Pictographic}✓✗]/gu)?.length ?? 0;
    const statusIcons = (expanded.match(/[✅☑✔✓❎❌✗]/gu) ?? [])
      .sort()
      .join('');
    return `${decorationCount}:${statusIcons}`;
  });
  // Shared counts and status markers leave room for different topic-appropriate icons.
  return signatures.findIndex(
    (signature, index) =>
      signatures.every(
        (other, otherIndex) => otherIndex === index || other !== signature,
      ) &&
      new Set(signatures.filter((_, otherIndex) => otherIndex !== index))
        .size === 1,
  );
}

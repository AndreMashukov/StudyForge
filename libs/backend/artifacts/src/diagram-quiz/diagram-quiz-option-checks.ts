import { createHash } from 'node:crypto';
import { restoreMermaidFullLabels } from '../mermaid/apply-mermaid-label-tooltips';
import type { IMermaidDrawing } from '../mermaid/describe-mermaid-drawing';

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

/** A box or an arrow of a drawing. */
interface IDrawingPart {
  /** What it is, apart from its texts. */
  kind: string;
  texts: string[];
  /** The boxes it is attached to: the ends of an arrow, or the group around a box. */
  boxes: { role: string; index: number }[];
}

/** Stops the search for matching parts in very regular drawings. */
const MAX_MATCH_ATTEMPTS = 200;

/** The entries that are left after pairing equal entries of both lists. */
function unpaired(entries: string[], others: string[]): string[] {
  const rest = [...others];
  return entries.filter((entry) => {
    const index = rest.indexOf(entry);
    if (index >= 0) rest.splice(index, 1);
    return index < 0;
  });
}

/** The boxes, followed by the arrows. */
function listParts({ boxes, links, ordered }: IMermaidDrawing): IDrawingPart[] {
  const attach = (role: string, index: number | undefined) =>
    index === undefined ? [] : [{ role, index }];
  return [
    ...boxes.map(({ text, details, group }, index) => ({
      // Without arrows, the order of the boxes is all that relates them.
      kind: links.length ? 'box' : `box ${index}`,
      texts: [text, ...details].filter(Boolean),
      boxes: attach('group', group),
    })),
    ...links.map(({ text, style, from, to }, index) => ({
      kind: `arrow ${style} ${ordered ? index : ''}`,
      texts: [text].filter(Boolean),
      boxes: [...attach('from', from), ...attach('to', to)],
    })),
  ];
}

/** Name every part after its own look and everything it is connected to. */
function nameParts(parts: IDrawingPart[]): string[] {
  const hash = (value: string[]) =>
    createHash('sha1').update(JSON.stringify(value)).digest('hex');
  const relations = parts.map(({ boxes }) => [...boxes]);
  parts.forEach(({ boxes }, part) =>
    boxes.forEach(({ role, index }) =>
      relations[index].push({ role: `${role} of`, index: part }),
    ),
  );
  // Each round reaches the parts that are one step further away.
  return parts.reduce(
    (names) =>
      names.map((name, part) =>
        hash([
          name,
          ...relations[part]
            .map(({ role, index }) => `${role} ${names[index]}`)
            .sort(),
        ]),
      ),
    parts.map(({ kind, texts }) => hash([kind, ...[...texts].sort()])),
  );
}

/** Whether the parts can be paired so that equal arrows connect equal boxes. */
function isSameDrawing(first: IDrawingPart[], second: IDrawingPart[]): boolean {
  let attempts = 0;
  const mark = (parts: IDrawingPart[], marked: number, label: number) =>
    parts.map((part, index) =>
      index === marked ? { ...part, kind: `${part.kind} ${label}` } : part,
    );
  const match = (parts: IDrawingPart[], others: IDrawingPart[]): boolean => {
    attempts += 1;
    const names = nameParts(parts);
    const otherNames = nameParts(others);
    if (
      attempts > MAX_MATCH_ATTEMPTS ||
      names.length !== otherNames.length ||
      unpaired(names, otherNames).length
    )
      return false;
    const repeated = names.findIndex((name, i) => names.indexOf(name) < i);
    if (repeated < 0) return true;
    // Parts with equal names can still be connected differently, for example in one ring of
    // four or in two pairs. Mark one of them and look for its counterpart.
    return otherNames.some(
      (name, index) =>
        name === names[repeated] &&
        match(mark(parts, repeated, repeated), mark(others, index, repeated)),
    );
  };
  return match(first, second);
}

/** Every way to leave out one occurrence of a text. */
function leaveOut(
  parts: IDrawingPart[],
  text: string | undefined,
): IDrawingPart[][] {
  if (text === undefined) return [parts];
  return parts.flatMap((part, index) => {
    const position = part.texts.indexOf(text);
    if (position < 0) return [];
    const texts = part.texts.filter((_, i) => i !== position);
    return [
      parts.map((other, i) => (i === index ? { ...part, texts } : other)),
    ];
  });
}

/**
 * Learners see one option at a time, so nearly equal drawings pass for duplicates. Two drawings
 * are lookalikes if the same arrows connect the same boxes and at most one text differs.
 * The order of connected boxes, their shapes and the layout direction do not count.
 */
export function areLookalikeDrawings(
  first: IMermaidDrawing,
  second: IMermaidDrawing,
): boolean {
  const parts = listParts(first);
  const otherParts = listParts(second);
  const texts = parts.flatMap((part) => part.texts);
  const otherTexts = otherParts.flatMap((part) => part.texts);
  const removed = unpaired(texts, otherTexts);
  const added = unpaired(otherTexts, texts);
  if (removed.length > 1 || added.length > 1) return false;
  return leaveOut(parts, removed[0]).some((rest) =>
    leaveOut(otherParts, added[0]).some((otherRest) =>
      isSameDrawing(rest, otherRest),
    ),
  );
}

export interface IComparableOption {
  /** Normalized Mermaid source. */
  source: string;
  drawing?: IMermaidDrawing;
  association?: string;
}

/** Why a learner would take one option for another, if at all. */
export function findDuplicateReason(
  option: IComparableOption,
  other: IComparableOption,
  otherName: string,
): string | undefined {
  if (option.source === other.source)
    return `duplicates ${otherName} after normalization`;
  if (
    option.drawing &&
    other.drawing &&
    areLookalikeDrawings(option.drawing, other.drawing)
  )
    return `looks almost the same as ${otherName}. Change at least two visible labels, or which boxes the arrows connect. Node IDs, box order, shapes, line thickness and layout direction do not count`;
  if (option.association && option.association === other.association)
    return `shows the same factual pairings as ${otherName}; the stem leaves arrow direction unspecified`;
  return undefined;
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

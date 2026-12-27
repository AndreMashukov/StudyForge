import { expandMermaidClickStatements } from './mermaid-click-statements';

export const MAX_VISIBLE_LABEL_CHARS = 28;

export interface IMermaidLabelTooltipsResult {
  source: string;
  nodeTooltips: Record<string, string>;
}

function detectDiagramType(source: string): string | null {
  const firstLine = source
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith('%%'));
  if (!firstLine) {
    return null;
  }
  const match = firstLine.match(/^([A-Za-z_][\w]*)/);
  return match?.[1]?.toLowerCase() ?? null;
}

function shortenLabel(text: string): string {
  const characters = Array.from(text);
  if (characters.length <= MAX_VISIBLE_LABEL_CHARS) return text;
  return `${characters.slice(0, MAX_VISIBLE_LABEL_CHARS - 1).join('').trimEnd()}…`;
}

/**
 * Decode Mermaid label encoding for human-readable tooltips/aria labels.
 * Mermaid renders `#91;` / `<br>` inside SVG nodes, but plain-text tooltips
 * must expand entity shorthand and break tags for display.
 */
export function decodeMermaidLabelForDisplay(label: string): string {
  return label
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/#quot;/g, '"')
    .replace(/#(\d+);/g, (_match, code: string) => {
      const charCode = Number.parseInt(code, 10);
      return Number.isFinite(charCode) ? String.fromCharCode(charCode) : _match;
    });
}

function shouldSkipLine(trimmedLine: string): boolean {
  return /^(?:(?:click|style|classDef|class|linkStyle|subgraph|end|flowchart|graph|sequenceDiagram|classDiagram|erDiagram|participant|actor)(?:\s|$)|%%)/i.test(
    trimmedLine
  );
}

interface IHashClickParseResult {
  nodeId: string;
  /** Complete tip text when present; null for truncated/empty tips. */
  tip: string | null;
}

function normalizeClickQuotes(value: string): string {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

/**
 * Match hash-click tooltip lines in double- or single-quoted form.
 * Truncated tips still match as hash-clicks so they can be dropped safely.
 * Any other `click` statement is also consumed so Mermaid never sees single quotes.
 */
function parseClickDirective(trimmedLine: string): IHashClickParseResult | null {
  const normalized = normalizeClickQuotes(trimmedLine.trim());
  const hashMatch = normalized.match(
    /^click\s+([A-Za-z_][\w]*)\s+(?:(["'])#\2|#)(.*)$/i
  );
  if (hashMatch) {
    const nodeId = hashMatch[1];
    const rest = hashMatch[3].trim();
    if (!rest) {
      return { nodeId, tip: null };
    }

    const tipMatch = rest.match(
      /^(["'])(.*?)\1(?:\s+(_blank|_self|_parent|_top))?\s*$/i
    );
    if (!tipMatch) {
      return { nodeId, tip: null };
    }

    const tip = tipMatch[2].trim();
    if (!tip) {
      return { nodeId, tip: null };
    }

    return { nodeId, tip };
  }

  const clickMatch = normalized.match(/^click\s+([A-Za-z_][\w]*)(?=\s|$)/i);
  if (!clickMatch) {
    return null;
  }

  return { nodeId: clickMatch[1], tip: null };
}

/**
 * Pull tip text out of hash-click lines, then remove those lines so Mermaid
 * never sees single-quoted or truncated click syntax.
 */
function extractHashClickTooltips(source: string): {
  sourceWithoutClicks: string;
  clickTooltips: Record<string, string>;
} {
  const clickTooltips: Record<string, string> = Object.create(null);
  const keptLines: string[] = [];

  for (const line of expandMermaidClickStatements(source)) {
    const parsed = parseClickDirective(line.trim());
    if (!parsed) {
      keptLines.push(line);
      continue;
    }

    if (parsed.tip && !clickTooltips[parsed.nodeId]) {
      clickTooltips[parsed.nodeId] = decodeMermaidLabelForDisplay(parsed.tip);
    }
  }

  return {
    sourceWithoutClicks: keptLines.join('\n'),
    clickTooltips,
  };
}

/** Model output may contain hover text that reveals the answer. */
export function stripMermaidClickDirectives(source: string): string {
  return extractHashClickTooltips(source).sourceWithoutClicks;
}

function formatHashClickDirective(nodeId: string, tip: string): string {
  const escaped = tip
    .replace(/\r?\n/g, '#10;')
    .replace(/"/g, '#quot;')
    .replace(/['‘’“”]/g, (char) => `#${char.charCodeAt(0)};`);
  return `click ${nodeId} "#" "${escaped}"`;
}

/**
 * Persist tooltips as well-formed double-quoted hash-click lines so sanitized
 * diagram source keeps hover text after generation gates rewrite drafts.
 */
function appendHashClickDirectives(
  source: string,
  nodeTooltips: Record<string, string>
): string {
  const entries = Object.entries(nodeTooltips);
  if (entries.length === 0) {
    return source;
  }

  const withoutExistingClicks = source.trimEnd();

  const clickLines = entries.map(([nodeId, tip]) =>
    formatHashClickDirective(nodeId, tip)
  );

  return `${withoutExistingClicks}\n${clickLines.join('\n')}`;
}

const NODE_LABEL = /\b([A-Za-z_]\w*)(\[\(|\(\[|\[\[|\(\(\(|\(\(|\{\{|\[\/|\[\\|\[|\(|\{)(?:"([^"\n]*)"|'([^'\n]*)'|([^\])}\n]+?))(\)\]|\]\)|\]\]|\)\)\)|\)\)|\}\}|\/\]|\\\]|[\])}])/g;
const SHAPE_CLOSINGS: Record<string, string[]> = {
  '[': [']'],
  '(': [')'],
  '{': ['}'],
  '[(': [')]'],
  '([': ['])'],
  '[[': [']]'],
  '((': ['))'],
  '(((': [')))'],
  '{{': ['}}'],
  '[/': ['/]', '\\]'],
  '[\\': ['\\]', '/]'],
};

function encodeNodeLabel(text: string): string {
  return text.replace(/\r?\n/g, '<br/>').replace(/"/g, '#quot;');
}

function mapNodeLabels(
  source: string,
  mapLabel: (nodeId: string, label: string) => string,
): string {
  const diagramType = detectDiagramType(source);
  if (!diagramType || !['flowchart', 'graph', 'classdiagram'].includes(diagramType)) {
    return source;
  }
  return source.split('\n').map((line) => {
    const trimmed = line.trim();
    if (diagramType === 'classdiagram' ? !/^class\s+\w+\[/.test(trimmed) : shouldSkipLine(trimmed)) {
      return line;
    }
    return line.replace(
      NODE_LABEL,
      (match, nodeId: string, opening: string, doubleQuoted: string | undefined,
        singleQuoted: string | undefined, unquoted: string | undefined, closing: string) => {
        if (!SHAPE_CLOSINGS[opening]?.includes(closing)) return match;
        const label = decodeMermaidLabelForDisplay((doubleQuoted ?? singleQuoted ?? unquoted ?? '').trim());
        const updated = mapLabel(nodeId, label);
        return updated === label ? match : `${nodeId}${opening}"${encodeNodeLabel(updated)}"${closing}`;
      },
    );
  }).join('\n');
}

/** Restore labels shortened by our gates while discarding clicks from the edited source. */
export function restoreMermaidFullLabels(source: string, trustedSource = source): string {
  const { sourceWithoutClicks, clickTooltips } = extractHashClickTooltips(trustedSource);
  const edited = source === trustedSource ? sourceWithoutClicks : stripMermaidClickDirectives(source);
  return mapNodeLabels(edited, (nodeId, label) => {
    const fullLabel = clickTooltips[nodeId];
    return fullLabel && shortenLabel(fullLabel) === label ? fullLabel : label;
  });
}

/** The full text of every label that is cut on screen, whether or not it is already shortened. */
export function listCutMermaidLabels(source: string): string[] {
  const cutLabels: string[] = [];
  mapNodeLabels(restoreMermaidFullLabels(source), (_nodeId, label) => {
    if (shortenLabel(label) !== label) cutLabels.push(label);
    return label;
  });
  return cutLabels;
}

/**
 * Shortens long node/class labels and records full-label tooltips for SVG post-processing.
 * Harvests LLM hash-click tips (including invalid single-quoted forms), then rewrites
 * them as parse-safe `click id "#" "tip"` lines so sanitized storage keeps hover text.
 * Supported for flowchart/graph and classDiagram sources.
 */
export function applyMermaidLabelTooltips(source: string): IMermaidLabelTooltipsResult {
  const { sourceWithoutClicks, clickTooltips } = extractHashClickTooltips(source);
  const diagramType = detectDiagramType(sourceWithoutClicks);
  if (!diagramType || !['flowchart', 'graph', 'classdiagram'].includes(diagramType)) {
    return { source: sourceWithoutClicks, nodeTooltips: {} };
  }

  const updated = mapNodeLabels(sourceWithoutClicks, (nodeId, label) => {
    const shortLabel = shortenLabel(label);
    if (shortLabel !== label) clickTooltips[nodeId] ??= label;
    return shortLabel;
  });
  return {
    source: appendHashClickDirectives(updated, clickTooltips),
    nodeTooltips: { ...clickTooltips },
  };
}

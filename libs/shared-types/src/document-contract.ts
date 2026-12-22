/**
 * Shared HTML output contract for document generation and validation.
 */
import {
  rulesTextRequiresInlineAnnotation,
  resolveSealedInlineAnnotationContractLines,
} from './inline-annotation-contract';
import {
  rulesTextRequiresLineFormatOutput,
  SEALED_LINE_FORMAT_HTML_OUTPUT_CONTRACT_LINES,
} from './line-format-contract';

export const ALLOWED_HTML_TAGS = [
  'p',
  'strong',
  'em',
  'b',
  'i',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'code',
  'pre',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'br',
  'span',
  'div',
  'blockquote',
  'hr',
  'a',
] as const;

export const DISALLOWED_HTML_TAGS = ['script', 'iframe', 'style', 'link', 'object', 'embed'] as const;

export const DISALLOWED_HTML_ATTRIBUTES = ['style'] as const;

export const DISALLOWED_EVENT_HANDLER_PREFIX = 'on';

export const WRAPPER_HTML_TAGS = ['html', 'head', 'body'] as const;

export const MERMAID_DIAGRAM_PREFIXES = [
  'flowchart',
  'graph',
  'sequenceDiagram',
  'classDiagram',
  'erDiagram',
  'stateDiagram',
  'stateDiagram-v2',
] as const;

export const PLOTLY_ALLOWED_TRACE_TYPES = [
  'scatter',
  'scatter3d',
  'surface',
  'contour',
  'bar',
  'heatmap',
  'mesh3d',
] as const;

export const DOCUMENT_AGENT_MAX_REPAIR_RETRIES = 2;

export const SEALED_HTML_OUTPUT_CONTRACT_LINES = [
  '- Output ONLY an HTML fragment — no full documents (<html>, <head>, <body>).',
  '- NO wrapper code blocks (do not wrap the entire document in ```html or ```markdown).',
  '- Start directly with the HTML content.',
  '- Ensure content directly addresses the user\'s request.',
  `- Allowed tags: ${ALLOWED_HTML_TAGS.join(', ')}.`,
  `- Do NOT include ${DISALLOWED_HTML_TAGS.map((tag) => `<${tag}>`).join(', ')}, or event handler attributes (${DISALLOWED_EVENT_HANDLER_PREFIX}click, ${DISALLOWED_EVENT_HANDLER_PREFIX}load, etc.).`,
  `- Do NOT include external stylesheets or inline ${DISALLOWED_HTML_ATTRIBUTES.join(', ')} attributes.`,
  '- Use semantic headings and paragraphs for readable structure.',
  '- Prefer <pre><code class="language-…"> for code samples and <ul>/<ol> for lists.',
  '- Do NOT include Mermaid diagrams, Plotly graphs, or mathematical LaTeX unless a selected domain rule explicitly asks for them.',
] as const;

export const PROMPT_DIAGRAM_COUNT_MIN = 1;
export const PROMPT_DIAGRAM_COUNT_MAX = 5;

export interface IHtmlDocumentPromptOptions {
  includeDiagrams?: boolean;
  diagramCount?: number;
}

export function isPromptDiagramCount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= PROMPT_DIAGRAM_COUNT_MIN &&
    value <= PROMPT_DIAGRAM_COUNT_MAX
  );
}

export function resolvePromptDiagramPromptOptions(payload: {
  sourceKind?: string;
  includeDiagrams?: boolean;
  diagramCount?: unknown;
}): IHtmlDocumentPromptOptions {
  if (payload.sourceKind !== 'prompt' || payload.includeDiagrams !== true) {
    return {};
  }

  return isPromptDiagramCount(payload.diagramCount)
    ? { includeDiagrams: true, diagramCount: payload.diagramCount }
    : { includeDiagrams: true };
}

function resolveSealedHtmlOutputContractLines(
  rules?: string,
  options?: IHtmlDocumentPromptOptions,
): readonly string[] {
  const lineFormatOutput = rulesTextRequiresLineFormatOutput(rules);
  const baseLines = lineFormatOutput
    ? SEALED_LINE_FORMAT_HTML_OUTPUT_CONTRACT_LINES
    : SEALED_HTML_OUTPUT_CONTRACT_LINES;

  let lines: readonly string[] = baseLines;
  if (options?.includeDiagrams) {
    const diagramTypes = MERMAID_DIAGRAM_PREFIXES.join(', ');
    const diagramLine = isPromptDiagramCount(options.diagramCount)
      ? `- Include exactly ${options.diagramCount} Mermaid ${options.diagramCount === 1 ? 'diagram' : 'diagrams'} using <pre><code class="language-mermaid"> blocks. Do not include more than ${options.diagramCount}. Supported diagram types: ${diagramTypes}.`
      : `- Include one or more Mermaid diagrams using <pre><code class="language-mermaid"> blocks where they clarify the topic. Supported diagram types: ${diagramTypes}.`;
    lines = baseLines.map((line) => (line.includes('Mermaid diagrams') ? diagramLine : line));
  }

  if (!lineFormatOutput && rulesTextRequiresInlineAnnotation(rules)) {
    lines = [...lines, ...resolveSealedInlineAnnotationContractLines(rules)];
  }

  return lines;
}

export function buildSealedHtmlOutputContract(
  rules?: string,
  options?: IHtmlDocumentPromptOptions,
): string {
  const contractLines = resolveSealedHtmlOutputContractLines(rules, options);
  return `[SEALED OUTPUT CONTRACT — overrides all instructions above]\n${contractLines.join('\n')}`;
}

export interface IHtmlScreenshotPromptInput {
  userPrompt?: string;
  rules?: string;
}

export function buildHtmlScreenshotDocumentPrompt({
  userPrompt,
  rules,
}: IHtmlScreenshotPromptInput): string {
  const hasRules = !!rules?.trim();
  const hasUserPrompt = !!userPrompt?.trim();

  const personaSection =
    'You are an expert vision AI. Analyze the provided screenshot and produce a StudyForge HTML fragment.';

  const defaultBehaviorSection = hasRules
    ? `**DEFAULT BEHAVIOR** (used only when Domain Rules and User Instructions do not specify otherwise):
- Extract visible content from the screenshot.
- Apply Domain Rules to that content. If Domain Rules define an output format, produce that format.
- Preserve code blocks and other content Domain Rules say to leave unchanged.
- Do NOT invent a comprehensive learning guide, glossary, or tutorial unless Domain Rules ask for it.
- Do NOT wrap the entire response in a code block.`
    : `**DEFAULT BEHAVIOR**:
- Extract ALL visible text, preserving headings, paragraphs, lists, tables, and code blocks as HTML.
- Preserve the hierarchical structure of the content.
- If the screenshot shows a UI, describe the interface, its purpose, and its components.
- Start with a descriptive H1 heading summarizing the screenshot content.`;

  const rulesSection = hasRules
    ? `**DOMAIN RULES** (primary task — mandatory; override Default Behavior):
---
${rules?.trim()}
---
Follow these rules exactly. If they define an output format, produce that result — not a plain OCR extract.`
    : '';

  const userSection = hasUserPrompt
    ? `**USER INSTRUCTIONS** (override Domain Rules and Default Behavior when they conflict):
${userPrompt?.trim()}`
    : '';

  return [
    personaSection,
    defaultBehaviorSection,
    rulesSection,
    userSection,
    buildSealedHtmlOutputContract(rules),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildFaithfulHtmlConversionPrompt(
  sourceMaterial: string,
  contextLabel?: string,
): string {
  const contextSection = contextLabel?.trim()
    ? `Context:\n${contextLabel.trim()}\n\n`
    : '';

  return [
    'You are an expert document converter. Convert the source material below into a StudyForge HTML fragment.',
    '',
    'Requirements:',
    '- Preserve the original meaning, headings, lists, tables, and code blocks from the source.',
    '- Use semantic HTML matching the source structure.',
    '- Do NOT invent a course outline, modules, glossary, summary sections, or diagrams unless they already exist in the source.',
    '- Do NOT expand or rewrite the content into a comprehensive learning guide.',
    '- Output ONLY an HTML fragment.',
    '',
    `${contextSection}Source material:`,
    sourceMaterial,
    '',
    buildSealedHtmlOutputContract(),
  ].join('\n');
}

export function buildHtmlDocumentPrompt(
  userPrompt: string,
  rules?: string,
  options?: IHtmlDocumentPromptOptions,
): string {
  const hasRules = !!rules?.trim();
  const lineFormatOutput = rulesTextRequiresLineFormatOutput(rules);
  const rulesSection = hasRules
    ? `**DOMAIN RULES** (primary task and output structure — follow these over generic learning-document defaults):
---
${rules}
---`
    : '';

  const personaSection = lineFormatOutput
    ? 'You are an expert content generator. Apply the Domain Rules to transform the source text. Output exactly one <pre> block with one transformed line per source word. Do not add titles, commentary, or other sections.'
    : hasRules
      ? 'You are an expert content generator. Apply the Domain Rules to the user\'s request. Do not invent a comprehensive learning guide, glossary, or tutorial unless the Domain Rules ask for it.'
      : 'You are an expert content generator. Generate comprehensive, well-structured content based on the user\'s request.';

  const userSection = `**User's Request:**
${userPrompt}`;

  return [
    personaSection,
    rulesSection,
    userSection,
    buildSealedHtmlOutputContract(rules, options),
  ]
    .filter(Boolean)
    .join('\n\n');
}

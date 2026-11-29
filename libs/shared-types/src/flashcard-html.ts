import { parseDocument } from 'htmlparser2';

/**
 * Flashcard HTML fragments (`frontHtml`, `backHtml`, `descriptionHtml`) as a
 * small serializable tree. The web renders the HTML directly; the mobile app
 * renders this tree with native views, so both show the same structure.
 */

type IHtmlNode = ReturnType<typeof parseDocument>['children'][number];
type IHtmlElement = Extract<IHtmlNode, { type: 'tag' | 'script' | 'style' }>;

export interface IFlashcardHtmlSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  href?: string;
  /** Class names of the inline elements around this text, outermost first. */
  classes?: string[];
}

export interface IFlashcardHtmlTextBlock {
  kind: 'text';
  /** Source tag (`p`, `h3`, `div`…); `span` for loose inline content. */
  tag: string;
  classes: string[];
  spans: IFlashcardHtmlSpan[];
}

export interface IFlashcardHtmlGroupBlock {
  kind: 'group';
  tag: string;
  classes: string[];
  children: IFlashcardHtmlBlock[];
}

export interface IFlashcardHtmlListItem {
  classes: string[];
  children: IFlashcardHtmlBlock[];
}

export interface IFlashcardHtmlListBlock {
  kind: 'list';
  ordered: boolean;
  classes: string[];
  items: IFlashcardHtmlListItem[];
}

export interface IFlashcardHtmlCodeBlock {
  kind: 'code';
  code: string;
  language?: string;
}

export interface IFlashcardHtmlTableCell {
  header: boolean;
  spans: IFlashcardHtmlSpan[];
}

export interface IFlashcardHtmlTableBlock {
  kind: 'table';
  rows: IFlashcardHtmlTableCell[][];
}

export interface IFlashcardHtmlDetailsBlock {
  kind: 'details';
  classes: string[];
  open: boolean;
  summary: IFlashcardHtmlSpan[];
  children: IFlashcardHtmlBlock[];
}

export type IFlashcardHtmlBlock =
  | IFlashcardHtmlTextBlock
  | IFlashcardHtmlGroupBlock
  | IFlashcardHtmlListBlock
  | IFlashcardHtmlCodeBlock
  | IFlashcardHtmlTableBlock
  | IFlashcardHtmlDetailsBlock;

const INLINE_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'br',
  'code',
  'em',
  'i',
  'kbd',
  'mark',
  'q',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'u',
]);
const SKIPPED_TAGS = new Set([
  'script',
  'style',
  'link',
  'meta',
  'head',
  'title',
  'iframe',
  'object',
  'embed',
  'noscript',
  'svg',
  'canvas',
  'img',
  'video',
  'audio',
]);
const CODE_LANGUAGE_CLASS_RE = /(?:^|\s)(?:language|lang)-([\w+#.-]+)/i;

function isElement(node: IHtmlNode): node is IHtmlElement {
  return node.type === 'tag' || node.type === 'script' || node.type === 'style';
}

function tagOf(node: IHtmlElement): string {
  return node.name.toLowerCase();
}

function classesOf(node: IHtmlElement): string[] {
  return (node.attribs.class ?? '').split(/\s+/).filter(Boolean);
}

function textContent(node: IHtmlNode): string {
  if (node.type === 'text') return node.data;
  if (!isElement(node)) return '';
  if (tagOf(node) === 'br') return '\n';
  return node.children.map(textContent).join('');
}

/** An inline element with only inline content below it. */
function isInline(node: IHtmlNode): boolean {
  if (node.type === 'text') return true;
  if (!isElement(node)) return false;
  const tag = tagOf(node);
  if (SKIPPED_TAGS.has(tag)) return true;
  return INLINE_TAGS.has(tag) && node.children.every(isInline);
}

function collectSpans(
  nodes: IHtmlNode[],
  style: Omit<IFlashcardHtmlSpan, 'text'> = {},
): IFlashcardHtmlSpan[] {
  const spans: IFlashcardHtmlSpan[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      spans.push({ ...style, text: node.data });
      continue;
    }
    if (!isElement(node)) continue;
    const tag = tagOf(node);
    if (SKIPPED_TAGS.has(tag)) continue;
    if (tag === 'br') {
      spans.push({ ...style, text: '\n' });
      continue;
    }
    const classes = classesOf(node);
    const href = tag === 'a' ? node.attribs.href : undefined;
    const next: Omit<IFlashcardHtmlSpan, 'text'> = {
      ...style,
      ...(style.bold || tag === 'strong' || tag === 'b' ? { bold: true } : {}),
      ...(style.italic || tag === 'em' || tag === 'i' ? { italic: true } : {}),
      ...(style.code || tag === 'code' || tag === 'kbd' ? { code: true } : {}),
      ...(href ? { href } : {}),
      ...(classes.length
        ? { classes: [...(style.classes ?? []), ...classes] }
        : {}),
    };
    spans.push(...collectSpans(node.children, next));
  }
  return spans;
}

/** Collapses HTML whitespace the way a browser does inside one text block. */
function normalizeSpans(spans: IFlashcardHtmlSpan[]): IFlashcardHtmlSpan[] {
  const out: IFlashcardHtmlSpan[] = [];
  let atLineStart = true;
  const trimLastEnd = () => {
    const last = out[out.length - 1];
    if (last && last.text !== '\n') last.text = last.text.replace(/ $/, '');
  };
  for (const span of spans) {
    if (span.text === '\n') {
      trimLastEnd();
      out.push({ ...span });
      atLineStart = true;
      continue;
    }
    let text = span.text.replace(/\s+/g, ' ');
    if (atLineStart || out[out.length - 1]?.text.endsWith(' ')) {
      text = text.replace(/^ /, '');
    }
    if (!text) continue;
    out.push({ ...span, text });
    atLineStart = false;
  }
  trimLastEnd();
  while (out[out.length - 1]?.text === '\n') out.pop();
  return out.filter((span) => span.text);
}

function hasText(spans: IFlashcardHtmlSpan[]): boolean {
  return spans.some((span) => span.text.trim());
}

function codeLanguage(pre: IHtmlElement): string | undefined {
  const classes = [
    pre.attribs.class ?? '',
    ...pre.children.map((child) =>
      isElement(child) && tagOf(child) === 'code'
        ? (child.attribs.class ?? '')
        : '',
    ),
  ];
  for (const value of classes) {
    const match = CODE_LANGUAGE_CLASS_RE.exec(value);
    if (match) return match[1].toLowerCase();
  }
  return undefined;
}

function tableRows(table: IHtmlElement): IFlashcardHtmlTableCell[][] {
  const rows: IFlashcardHtmlTableCell[][] = [];
  const visit = (nodes: IHtmlNode[]) => {
    for (const node of nodes) {
      if (!isElement(node)) continue;
      const tag = tagOf(node);
      if (tag === 'tr') {
        const cells = node.children
          .filter(
            (cell): cell is IHtmlElement =>
              isElement(cell) && ['td', 'th'].includes(tagOf(cell)),
          )
          .map((cell) => ({
            header: tagOf(cell) === 'th',
            spans: normalizeSpans(collectSpans(cell.children)),
          }));
        if (cells.length) rows.push(cells);
      } else if (['thead', 'tbody', 'tfoot'].includes(tag)) {
        visit(node.children);
      }
    }
  };
  visit(table.children);
  return rows;
}

function parseBlocks(nodes: IHtmlNode[]): IFlashcardHtmlBlock[] {
  const blocks: IFlashcardHtmlBlock[] = [];
  let inline: IHtmlNode[] = [];
  const flush = () => {
    const spans = normalizeSpans(collectSpans(inline));
    inline = [];
    if (hasText(spans)) {
      blocks.push({ kind: 'text', tag: 'span', classes: [], spans });
    }
  };

  for (const node of nodes) {
    if (isInline(node)) {
      inline.push(node);
      continue;
    }
    if (!isElement(node)) continue;
    flush();
    const tag = tagOf(node);
    const classes = classesOf(node);

    if (tag === 'pre') {
      const code = textContent(node).replace(/^\n/, '').replace(/\s+$/, '');
      if (code.trim()) {
        const language = codeLanguage(node);
        blocks.push({ kind: 'code', code, ...(language ? { language } : {}) });
      }
    } else if (tag === 'ul' || tag === 'ol') {
      const items = node.children
        .filter(
          (child): child is IHtmlElement =>
            isElement(child) && tagOf(child) === 'li',
        )
        .map((item) => ({
          classes: classesOf(item),
          children: parseBlocks(item.children),
        }))
        .filter((item) => item.children.length);
      if (items.length) {
        blocks.push({ kind: 'list', ordered: tag === 'ol', classes, items });
      }
    } else if (tag === 'table') {
      const rows = tableRows(node);
      if (rows.length) blocks.push({ kind: 'table', rows });
    } else if (tag === 'details') {
      const summaryNode = node.children.find(
        (child): child is IHtmlElement =>
          isElement(child) && tagOf(child) === 'summary',
      );
      const summary = normalizeSpans(
        collectSpans(summaryNode?.children ?? []),
      );
      blocks.push({
        kind: 'details',
        classes,
        open: 'open' in node.attribs,
        summary: hasText(summary) ? summary : [{ text: 'Details' }],
        children: parseBlocks(
          node.children.filter((child) => child !== summaryNode),
        ),
      });
    } else if (node.children.every(isInline)) {
      const spans = normalizeSpans(collectSpans(node.children));
      if (hasText(spans)) blocks.push({ kind: 'text', tag, classes, spans });
    } else {
      const children = parseBlocks(node.children);
      if (children.length) {
        blocks.push({ kind: 'group', tag, classes, children });
      }
    }
  }
  flush();
  return blocks;
}

/** Parses a flashcard HTML fragment into display blocks. */
export function parseFlashcardHtml(html: string): IFlashcardHtmlBlock[] {
  if (!html.trim()) return [];
  return parseBlocks(parseDocument(html).children);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Plain text to a simple HTML fragment for legacy flashcards. Keeps paragraph
 * breaks (blank line) and line breaks (single newline).
 */
export function flashcardTextToHtml(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed
    .split(/\n\s*\n/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br />')}</p>`)
    .join('');
}

/** Display HTML for one side of a card: the HTML field, else the plain text. */
export function resolveFlashcardHtml(
  html: string | undefined,
  text: string | undefined,
): string {
  if (html?.trim()) return html;
  if (text?.trim()) return flashcardTextToHtml(text);
  return '';
}

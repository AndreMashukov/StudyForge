import { z } from 'zod';
import { repairMathText } from './math-text';

/**
 * Rich Workspace agent replies: tables, Mermaid diagrams, LaTeX formulas and
 * Plotly plots in the reply markdown.
 *
 * The planner returns its reply inside a JSON string, so a LaTeX backslash the
 * model forgot to double is read as a JSON escape: `\frac` arrives as a form
 * feed plus "rac", `\theta` as a tab plus "heta". `normalizeAgentReplyMarkdown`
 * repairs that at render time (web and mobile, streamed and stored replies)
 * and converts `\(…\)` / `\[…\]` to the dollar delimiters remark-math reads,
 * putting a one-line `$$…$$` on lines of its own so it renders as a block.
 */

/** Page the mobile app loads in a WebView to render a rich reply. */
export const AGENT_REPLY_EMBED_PATH = '/embed/agent-reply.html';

/** Global the mobile app sets before the embed page loads. */
export const AGENT_REPLY_EMBED_GLOBAL = '__SF_AGENT_REPLY__';

export const agentReplyEmbedPayloadSchema = z.object({
  /** Markdown for `markdown`; plain text that may hold formulas for `mathText`. */
  markdown: z.string().max(100_000),
  theme: z.enum(['light', 'dark']).default('dark'),
  /**
   * `markdown`: an agent reply (tables, diagrams, formulas, plots).
   * `mathText`: one piece of quiz text with formulas drawn (ADR 021).
   */
  format: z.enum(['markdown', 'mathText']).default('markdown'),
  /** Type size for `mathText`, matching the native text it replaces. */
  size: z.enum(['body', 'title', 'caption']).default('body'),
});

export type AgentReplyEmbedPayload = z.output<typeof agentReplyEmbedPayloadSchema>;
/** What a caller passes: `format` and `size` have defaults. */
export type AgentReplyEmbedPayloadInput = z.input<typeof agentReplyEmbedPayloadSchema>;

/** Messages the embed page posts to the app. */
export const agentReplyEmbedMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('height'), value: z.number().nonnegative() }),
  z.object({ type: z.literal('link'), href: z.string().min(1) }),
]);

export type AgentReplyEmbedMessage = z.output<typeof agentReplyEmbedMessageSchema>;

interface ISegment {
  code: boolean;
  text: string;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

/** Splits markdown into code (fenced blocks, inline code) and prose segments. */
function splitCode(markdown: string): ISegment[] {
  const segments: ISegment[] = [];
  const push = (code: boolean, text: string) => {
    if (!text) return;
    const last = segments[segments.length - 1];
    if (last && last.code === code) {
      last.text += text;
    } else {
      segments.push({ code, text });
    }
  };
  const pushProse = (text: string) => {
    let index = 0;
    for (const match of text.matchAll(/`[^`\n]+`/g)) {
      const start = match.index ?? 0;
      push(false, text.slice(index, start));
      push(true, match[0]);
      index = start + match[0].length;
    }
    push(false, text.slice(index));
  };

  const lines = markdown.split(/(?<=\n)/);
  let fence: string | null = null;
  let prose = '';
  for (const line of lines) {
    const marker = FENCE_RE.exec(line)?.[1];
    if (fence) {
      push(true, line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (marker) {
      pushProse(prose);
      prose = '';
      fence = marker;
      push(true, line);
      continue;
    }
    prose += line;
  }
  pushProse(prose);
  return segments;
}

function normalizeProse(prose: string): string {
  // Restores commands JSON swallowed (\frac, \theta, \nabla…), then moves
  // \( \) and \[ \] to the dollar delimiters remark-math reads.
  const dollars = repairMathText(prose)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_whole, body: string) => `$$${body}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_whole, body: string) => `$${body}$`);
  return dollars.replace(
    /^([ \t]*)\$\$([^\n]+?)\$\$[ \t]*$/gm,
    // remark-math only shows $$…$$ as a centred block when the delimiters
    // stand on their own lines; models usually write it on one line.
    (_whole, indent: string, body: string) => `${indent}$$\n${indent}${body.trim()}\n${indent}$$`,
  );
}

/** Repairs JSON-escape damage and normalizes math delimiters (see above). */
const RICH_BLOCK_RE = /```[ \t]*(mermaid|plotly|graph)\b([\s\S]*?)```/g;

/**
 * A diagram or plot block is only a code block when its fences stand on lines
 * of their own. Models sometimes write it inline (```plotly {...}```) or start
 * the content on the fence line; markdown then shows it as inline code text.
 * Rebuilds such blocks; well-formed ones are left alone.
 */
function repairRichBlocks(markdown: string): string {
  return markdown.replace(
    RICH_BLOCK_RE,
    (whole, language: string, body: string, offset: number, text: string) => {
      const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
      const opensLine = /^ {0,3}$/.test(text.slice(lineStart, offset));
      const firstLineEnd = body.indexOf('\n');
      const contentOnFenceLine =
        firstLineEnd === -1 || body.slice(0, firstLineEnd).trim().length > 0;
      const closesLine = /\n[ \t]*$/.test(body);
      if (opensLine && !contentOnFenceLine && closesLine) {
        return whole;
      }
      const code = body.trim();
      if (!code) {
        return whole;
      }
      return `\n\n\`\`\`${language}\n${code}\n\`\`\`\n\n`;
    },
  );
}

export function normalizeAgentReplyMarkdown(markdown: string): string {
  return splitCode(repairRichBlocks(markdown))
    .map((segment) => (segment.code ? segment.text : normalizeProse(segment.text)))
    .join('');
}

const RICH_FENCE_RE = /^ {0,3}(?:`{3,}|~{3,})\s*(?:mermaid|plotly|graph)\b/im;
const TABLE_RE = /^ *\|.*\|? *\n *\|? *:?-{3,}:? *(?:\| *:?-{3,}:? *)*\|? *$/m;
/** Pandoc's rule: no space after the opening `$`, none before the closing one. */
const INLINE_MATH_RE = /(?<![\\$])\$(?=[^\s$])[^$\n]*[^\s$\\]\$(?!\d)/;

/**
 * True when a reply has content that native text cannot show: a diagram or
 * plot block, a table, or a formula. "Costs $5 and $10" is not a formula.
 */
export function agentReplyNeedsRichView(markdown: string): boolean {
  if (RICH_FENCE_RE.test(markdown)) {
    return true;
  }
  const prose = splitCode(markdown)
    .filter((segment) => !segment.code)
    .map((segment) => segment.text)
    .join('');
  return TABLE_RE.test(prose) || prose.includes('$$') || INLINE_MATH_RE.test(prose);
}

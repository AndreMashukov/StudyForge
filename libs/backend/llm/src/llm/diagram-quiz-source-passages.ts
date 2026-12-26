import { iterateSearchTokens } from '@shared-types';

const PASSAGE_LENGTH = 900;
const PASSAGE_OVERLAP = 160;
const MAX_PASSAGES = 3;
const FALLBACK_LENGTH = 8_000;
const MIN_SOURCE_QUOTE_LENGTH = 12;
const MAX_SHORTENED_QUOTE_SPAN = 600;
const ELLIPSIS = /\s*[[(]?\.{3,}[\])]?\s*/;
/** The start of a sentence, or of a Mermaid message such as "A->>B: text". */
const STATEMENT_START =
  /(?<=[.!?]['")\]]*\s|[。！？]['")\]」』]*\s?)(?=[^\s\p{Ll}])|\b\w+\s*-{1,2}>{1,2}\s*[+-]?\w+\s*:/uy;
const COMMON_WORDS = new Set([
  'about',
  'after',
  'also',
  'answer',
  'based',
  'best',
  'correct',
  'diagram',
  'does',
  'each',
  'following',
  'from',
  'have',
  'option',
  'should',
  'shows',
  'that',
  'their',
  'them',
  'then',
  'these',
  'this',
  'used',
  'using',
  'what',
  'when',
  'which',
  'with',
  'would',
]);

function terms(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const { term, unspaced } of iterateSearchTokens(text)) {
    if ((unspaced || term.length >= 3 || /^\d+$/.test(term)) && !COMMON_WORDS.has(term)) {
      tokens.add(term);
    }
  }
  return tokens;
}

/** Rank overlapping source passages for a question. Preserve the source wording for citation checks. */
export function selectDiagramQuizSourcePassages(
  source: string,
  query: string,
): string[] {
  const text = source.trim();
  if (!text) return [];
  if (text.length <= MAX_PASSAGES * PASSAGE_LENGTH) return [text];

  const queryTerms = terms(query);
  const passages: { text: string; index: number; score: number }[] = [];
  for (let start = 0; start < text.length; ) {
    const limit = Math.min(start + PASSAGE_LENGTH, text.length);
    const boundary = text.lastIndexOf(' ', limit);
    let end =
      limit < text.length && boundary > start + PASSAGE_LENGTH / 2
        ? boundary
        : limit;
    // Keep UTF-16 surrogate pairs intact at both excerpt boundaries.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    const excerpt = text.slice(start, end).trim();
    let score = 0;
    for (const term of terms(excerpt)) {
      if (queryTerms.has(term)) score += /^\d+$/.test(term) ? 2 : 1;
    }
    passages.push({ text: excerpt, index: passages.length, score });
    if (end === text.length) break;
    start = end - PASSAGE_OVERLAP;
    if (/[\uDC00-\uDFFF]/.test(text[start])) start--;
  }
  if (!passages.some((passage) => passage.score > 0)) {
    const end = /[\uD800-\uDBFF]/.test(text[FALLBACK_LENGTH - 1] ?? '')
      ? FALLBACK_LENGTH - 1
      : FALLBACK_LENGTH;
    return [text.slice(0, end).trimEnd()];
  }
  return passages
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, MAX_PASSAGES)
    .sort((a, b) => a.index - b.index)
    .map((passage) => passage.text);
}

/** Ignore differences that keep the wording: whitespace, backticks and quote-mark style. */
export function normalizeQuote(text: string): string {
  return text
    .replace(/`/g, '')
    .replace(/["'“”‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Converting a lesson from HTML leaves a space where inline tags end: "(2026) ." for "(2026).". */
export function normalizeSourceQuote(text: string): string {
  return normalizeQuote(text)
    .replace(/…/g, '...')
    .replace(/ (?=[.,;:!?)\]])/g, '');
}

function startsStatement(text: string, index: number): boolean {
  STATEMENT_START.lastIndex = index;
  return STATEMENT_START.test(text);
}

/**
 * Find a reviewer's quote in the lesson. A quote joined with "..." may only leave out whole
 * statements, because dropping words such as "not" or "unless" would change what one says.
 * It resolves to the full passage, so that what it left out stays visible.
 */
export function resolveSourceQuote(
  excerpt: string | null | undefined,
  normalizedSource: string,
): string | undefined {
  if (!excerpt) return undefined;
  const quote = normalizeSourceQuote(excerpt);
  const [first, ...rest] = normalizedSource.includes(quote)
    ? [quote]
    : quote.split(ELLIPSIS).filter(Boolean);
  if (!first || [first, ...rest].some((part) => part.length < MIN_SOURCE_QUOTE_LENGTH))
    return undefined;

  let start = normalizedSource.indexOf(first);
  if (!rest.length) return start < 0 ? undefined : excerpt;
  for (; start >= 0; start = normalizedSource.indexOf(first, start + 1)) {
    const passage = normalizedSource.slice(start, start + MAX_SHORTENED_QUOTE_SPAN);
    let end = first.length;
    const keepsStatementsWhole = rest.every((part) => {
      const next = passage.indexOf(part, end);
      if (next < 0) return false;
      // Punctuation that closes the previous part does not count as left out.
      const omitted = passage.slice(end, next).replace(/^['")\]」』.!?。！？]*\s*/, '');
      end = next + part.length;
      return (
        !omitted ||
        (startsStatement(passage, next - omitted.length) && startsStatement(passage, next))
      );
    });
    if (keepsStatementsWhole) return passage.slice(0, end);
  }
  return undefined;
}

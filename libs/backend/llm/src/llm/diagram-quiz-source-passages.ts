import { iterateSearchTokens } from '@shared-types';

const PASSAGE_LENGTH = 900;
const PASSAGE_OVERLAP = 160;
const MAX_PASSAGES = 3;
const FALLBACK_LENGTH = 8_000;
const MIN_SOURCE_QUOTE_LENGTH = 12;
const MAX_FULL_PASSAGE_LENGTH = 600;
const ELLIPSIS = /\s*[[(]?\.{3,}[\])]?\s*/;
/** The start of a sentence, or of a Mermaid message such as "A->>B: text". */
const STATEMENT_START =
  /(?<=[.!?]['")\]]*\s|[。！？]['")\]」』]*\s?)(?=[^\s\p{Ll}])|\b\w+\s*-{1,2}>{1,2}\s*[+-]?\w+\s*:/gu;
const WORDS = /[\p{L}\p{N}]/u;
/** Words that can change what a statement says when a quote leaves them out. */
const MEANING_WORDS =
  /\b(?:no|not|nor|never|none|nothing|neither|cannot|without|hardly|rarely|unable|fail(?:s|ed)?|unless|except|only|if|when|until|but|however|although|though|despite|whereas)\b|n't\b/i;
/** Inside one statement, these may start another claim: "Ann checked 40 and Ben checked 12". */
const JOINING_WORDS =
  /[;:|]|\s[-*]\s|\b(?:than|instead|and|or|so|then|while|because|since|after|before|which|who|whose|that|where)\b/i;
/** Words that show a quote is in English, the only language the two lists above cover. */
const ENGLISH_WORDS =
  /\b(?:the|and|with|from|that|this|its|their|they|which|into|about|you|your)\b/i;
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

/**
 * Ignore differences that keep the wording: whitespace, backticks, quote-mark style, and the
 * backslashes that models add when they escape a quote mark or line break twice.
 */
export function normalizeQuote(text: string): string {
  return text
    .replace(/\\[nrt]/g, ' ')
    .replace(/[\\`]/g, '')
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

/**
 * Whether the text left out between two parts of a quote could change what the lesson says.
 * Statements left out as a whole do not count.
 */
function changesMeaning(
  source: string,
  statementStarts: readonly number[],
  from: number,
  to: number,
  isEnglish: boolean,
): boolean {
  const starts = statementStarts.filter((start) => start >= from && start <= to);
  // Without its start, a statement would seem to be about the subject of the previous part.
  if (starts.length && WORDS.test(source.slice(starts[starts.length - 1], to))) return true;
  const cut = source.slice(from, starts.length ? starts[0] : to);
  if (!WORDS.test(cut)) return false;
  return !isEnglish || MEANING_WORDS.test(cut) || (!starts.length && JOINING_WORDS.test(cut));
}

/**
 * Find a reviewer's quote in the lesson. A quote shortened with "..." needs every part in the
 * lesson, in order, and may not leave out words that could change the meaning.
 * It resolves to the full passage if that is short, so that what it left out stays visible.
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
  const statementStarts = Array.from(
    normalizedSource.matchAll(STATEMENT_START),
    ({ index }) => index,
  );
  const isEnglish = ENGLISH_WORDS.test(quote);
  for (; start >= 0; start = normalizedSource.indexOf(first, start + 1)) {
    let end = start + first.length;
    const keepsMeaning = rest.every((part) => {
      const from = end;
      const to = normalizedSource.indexOf(part, from);
      end = to + part.length;
      return to >= 0 && !changesMeaning(normalizedSource, statementStarts, from, to, isEnglish);
    });
    if (!keepsMeaning) continue;
    return end - start <= MAX_FULL_PASSAGE_LENGTH ? normalizedSource.slice(start, end) : excerpt;
  }
  return undefined;
}

import { iterateSearchTokens } from '@shared-types';

const PASSAGE_LENGTH = 900;
const PASSAGE_OVERLAP = 160;
const MAX_PASSAGES = 3;
const FALLBACK_LENGTH = 8_000;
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

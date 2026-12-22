import {
  rulesTextRequiresInlineAnnotation,
  rulesTextRequiresSeparateClosingPoemLines,
} from '@shared-types';
import type { DocumentRule, ValidationFinding } from './types';

// A quoted particle may itself be part of a word or phrase, as in “的”字结构.
const CJK_TOKEN = /[\u4e00-\u9fff0-9]*[\u4e00-\u9fff][\u4e00-\u9fff0-9]*(?:[”’」』"'][\u4e00-\u9fff0-9]+)*/g;
const INLINE_ANNOTATION = /^[”’」』"']?\s*\[[^[\]\n]+?\s-\s[^[\]\n]+\]/;
const TONE_MARK = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňḿ]/i;
const RUBY_TAG = /<\s*\/?\s*(?:ruby|rt)\b/i;
const PRE_CODE_BLOCK =
  /<pre\b[^>]*>\s*<code\b[^>]*>[\s\S]*?<\/code>\s*<\/pre>/gi;
const VISIBLE_MARKUP = /(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)|(<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr|td|th|blockquote|pre|section)>)|<[^>]+>|(&(?:nbsp|amp|lt|gt|quot|#39);)/gi;
const HTML_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
};
const DOCUMENT_HEADING = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>|^[ \t]{0,3}(#{1,6})[ \t]+([^\n]+)$/gim;
const CLOSING_POEM_HEADING = /^(?:[結结]\s*[語语]\s*[詩诗](?:\s*[（(]Closing Poem[）)])?|Closing Poem(?:\s*[（(](?:[結结]\s*[語语]\s*[詩诗]|Traditional (?:Mandarin|Chinese))[）)])?)$/i;
const PINYIN_SYLLABLE =
  /^(?:(?:zh|ch|sh)|[bpmfdtnlgkhjqxrzcsyw])?(?:a|o|e|ai|ei|ao|ou|an|en|ang|eng|er|i|ia|ie|iao|iu|ian|in|iang|ing|iong|u|ua|uo|uai|ui|uan|un|uang|ong|v|ve|van|vn|ü|üe|üan|ün)$/;
const ENGLISH_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'function',
  'return',
  'true',
  'false',
  'when',
  'then',
  'else',
  'not',
  'are',
  'have',
  'will',
  'into',
  'your',
  'code',
  'type',
  'none',
  'error',
  'class',
  'import',
]);

const MAX_FINDINGS = 12;

function appliedRulesRequireInlineAnnotation(rules: DocumentRule[]): boolean {
  return rules.some((rule) => rulesTextRequiresInlineAnnotation(rule.content));
}

interface IVisibleLine {
  text: string;
  sourceEnds: number[];
}

// Preserve the original HTML offset after every visible character so missing
// annotations can be inserted without rewriting tags or surrounding text.
function visibleLines(html: string): IVisibleLine[] {
  const parts: string[] = [];
  const sourceEnds: number[] = [];
  let cursor = 0;

  function appendLiteral(end: number) {
    parts.push(html.slice(cursor, end));
    for (let index = cursor; index < end; index += 1) {
      sourceEnds.push(index + 1);
    }
  }

  for (const match of html.matchAll(VISIBLE_MARKUP)) {
    const start = match.index ?? 0;
    appendLiteral(start);
    cursor = start + match[0].length;
    const replacement = match[1] ? ' ' : match[2] ? '\n' : match[3] ? HTML_ENTITIES[match[3].toLowerCase()] : undefined;
    if (replacement) {
      parts.push(replacement);
      sourceEnds.push(cursor);
    }
  }
  appendLiteral(html.length);

  const lines: IVisibleLine[] = [];
  let lineStart = 0;
  for (const text of parts.join('').split('\n')) {
    if (text.trim()) {
      lines.push({ text, sourceEnds: sourceEnds.slice(lineStart, lineStart + text.length) });
    }
    lineStart += text.length + 1;
  }
  return lines;
}

function withoutClosingPoemSection(html: string): string {
  const headings = [...html.matchAll(DOCUMENT_HEADING)].map((match) => ({
    start: match.index,
    level: match[1] ? Number(match[1]) : match[3].length,
    text: visibleLines(match[2] ?? match[4]).map((line) => line.text.trim()).join(' ').replace(/\[[^\]]*\]|[*_]/g, '').replace(/\s+/g, ' ').trim(),
  }));
  const poemIndex = headings.findIndex((heading) => CLOSING_POEM_HEADING.test(heading.text));
  if (poemIndex < 0) {
    return html;
  }

  const poem = headings[poemIndex];
  const nextSection = headings.slice(poemIndex + 1).find((heading) => heading.level <= poem.level);
  const end = nextSection?.start ?? html.length;
  return html.slice(0, poem.start) + maskExcludedRegion(html.slice(poem.start, end)) + html.slice(end);
}

function maskExcludedRegion(region: string): string {
  return '\n'.padEnd(region.length, ' ');
}

function annotationProse(html: string, rules: DocumentRule[]): string {
  const withoutCode = html.replace(PRE_CODE_BLOCK, maskExcludedRegion);
  return rules.some((rule) => rulesTextRequiresSeparateClosingPoemLines(rule.content))
    ? withoutClosingPoemSection(withoutCode)
    : withoutCode;
}

function isPinyinSyllable(word: string): boolean {
  const normalized = word
    .toLowerCase()
    .replace(/[1-5]$/, '')
    .replace(/v/g, 'ü');
  if (normalized.length < 2 || normalized.length > 6) {
    return false;
  }
  return PINYIN_SYLLABLE.test(normalized);
}

function isPinyinTranscriptionLine(line: string): boolean {
  if (/[\u4e00-\u9fff]/.test(line) || line.includes('[')) {
    return false;
  }
  if (TONE_MARK.test(line)) {
    return true;
  }

  const words = line.split(/[^A-Za-z0-9ü]+/).filter((word) => word.length > 0);
  if (words.length < 5) {
    return false;
  }
  if (words.some((word) => ENGLISH_WORDS.has(word.toLowerCase()) || word.length > 6)) {
    return false;
  }
  const pinyinCount = words.filter((word) => isPinyinSyllable(word)).length;
  return pinyinCount >= 5 && pinyinCount / words.length >= 0.75;
}

interface IMissingAnnotation {
  token: string;
  index: number;
}

function missingAnnotationTokens(line: string): IMissingAnnotation[] {
  const missing: IMissingAnnotation[] = [];
  for (const match of line.matchAll(CJK_TOKEN)) {
    const token = match[0];
    const index = match.index ?? 0;
    const after = line.slice(index + token.length);
    if (!INLINE_ANNOTATION.test(after)) {
      missing.push({ token, index });
    }
  }
  return missing;
}

function missingAnnotationContext(line: string, missing: IMissingAnnotation): string {
  const start = Math.max(0, missing.index - 65);
  const end = Math.min(line.length, missing.index + missing.token.length + 65);
  return line.slice(start, end).replace(/\s+/g, ' ').trim();
}

export interface IInlineAnnotationRepairTarget {
  index: number;
  token: string;
  context: string;
  insertAt: number;
}

export function findInlineAnnotationRepairTargets(
  htmlFragment: string,
  rules: DocumentRule[],
): IInlineAnnotationRepairTarget[] {
  if (!appliedRulesRequireInlineAnnotation(rules)) return [];

  const targets: IInlineAnnotationRepairTarget[] = [];
  for (const line of visibleLines(annotationProse(htmlFragment, rules))) {
    for (const missing of missingAnnotationTokens(line.text)) {
      const end = missing.index + missing.token.length;
      // Keep a closing quotation mark with its quoted word.
      const lastCharacter = /[”’」』"']/.test(line.text.charAt(end)) ? end : end - 1;
      targets.push({
        index: targets.length,
        token: missing.token,
        context: missingAnnotationContext(line.text, missing),
        insertAt: line.sourceEnds[lastCharacter],
      });
    }
  }
  return targets;
}

export function validateInlineAnnotationOutput(
  htmlFragment: string,
  rules: DocumentRule[] = [],
): ValidationFinding[] {
  if (!appliedRulesRequireInlineAnnotation(rules)) {
    return [];
  }

  const prose = annotationProse(htmlFragment, rules);
  const findings: ValidationFinding[] = [];
  if (RUBY_TAG.test(prose)) {
    findings.push({
      severity: 'error',
      code: 'INLINE_ANNOTATION_RUBY',
      category: 'rules',
      message: 'Pinyin must not be placed above the characters with ruby or rt tags',
      repairHint:
        'Remove <ruby> and <rt>. Write each Chinese word inline as 汉字 [pinyin - english] on the same line.',
    });
  }

  for (const { text: line } of visibleLines(prose)) {
    if (findings.length >= MAX_FINDINGS) {
      break;
    }
    if (isPinyinTranscriptionLine(line)) {
      findings.push({
        severity: 'error',
        code: 'INLINE_ANNOTATION_PINYIN_LINE',
        category: 'rules',
        message: 'Pinyin is on its own line instead of inline after the Chinese word',
        pathOrSnippet: line.replace(/\s+/g, ' ').trim().slice(0, 160),
        repairHint:
          'Delete the separate pinyin line. Put each annotation in brackets on the same line as the Chinese word: 汉字 [pinyin - english].',
      });
      continue;
    }

    const missing = missingAnnotationTokens(line);
    if (missing.length > 0) {
      findings.push({
        severity: 'error',
        code: 'INLINE_ANNOTATION_MISSING',
        category: 'rules',
        message: 'Chinese text is missing an inline [pinyin - english] annotation',
        pathOrSnippet: missingAnnotationContext(line, missing[0]),
        repairHint: `Rewrite this line so each Chinese word is followed by [pinyin - english] on the same line. Example: 45岁 [sìshíwǔ suì - 45-year-old] 男子 [nánzǐ - man]. Missing: ${missing.slice(0, 5).map(({ token }) => token).join(', ')}${missing.length > 1 ? `; other contexts: ${missing.slice(1, 5).map((entry) => missingAnnotationContext(line, entry)).join(' | ')}` : ''}`,
      });
    }
  }

  return findings;
}

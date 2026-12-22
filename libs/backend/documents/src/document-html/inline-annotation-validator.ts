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

function visibleLines(html: string): string[] {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|td|th|blockquote|pre|section)>/gi, '\n');
  const text = withBreaks
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  return text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0);
}

function withoutClosingPoemSection(html: string): string {
  const headings = [...html.matchAll(DOCUMENT_HEADING)].map((match) => ({
    start: match.index,
    level: match[1] ? Number(match[1]) : match[3].length,
    text: visibleLines(match[2] ?? match[4]).join(' ').replace(/\[[^\]]*\]|[*_]/g, '').trim(),
  }));
  const poemIndex = headings.findIndex((heading) => CLOSING_POEM_HEADING.test(heading.text));
  if (poemIndex < 0) {
    return html;
  }

  const poem = headings[poemIndex];
  const nextSection = headings.slice(poemIndex + 1).find((heading) => heading.level <= poem.level);
  return `${html.slice(0, poem.start)}\n${html.slice(nextSection?.start ?? html.length)}`;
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

function missingAnnotationTokens(line: string): string[] {
  const missing: string[] = [];
  for (const match of line.matchAll(CJK_TOKEN)) {
    const token = match[0];
    const after = line.slice((match.index ?? 0) + token.length);
    if (!INLINE_ANNOTATION.test(after)) {
      missing.push(token);
    }
  }
  return missing;
}

export function validateInlineAnnotationOutput(
  htmlFragment: string,
  rules: DocumentRule[] = [],
): ValidationFinding[] {
  if (!appliedRulesRequireInlineAnnotation(rules)) {
    return [];
  }

  const withoutCode = htmlFragment.replace(PRE_CODE_BLOCK, '\n');
  const prose = rules.some((rule) => rulesTextRequiresSeparateClosingPoemLines(rule.content))
    ? withoutClosingPoemSection(withoutCode)
    : withoutCode;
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

  for (const line of visibleLines(prose)) {
    if (findings.length >= MAX_FINDINGS) {
      break;
    }
    if (isPinyinTranscriptionLine(line)) {
      findings.push({
        severity: 'error',
        code: 'INLINE_ANNOTATION_PINYIN_LINE',
        category: 'rules',
        message: 'Pinyin is on its own line instead of inline after the Chinese word',
        pathOrSnippet: line.slice(0, 160),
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
        pathOrSnippet: line.slice(0, 160),
        repairHint: `Rewrite this line so each Chinese word is followed by [pinyin - english] on the same line. Example: 45岁 [sìshíwǔ suì - 45-year-old] 男子 [nánzǐ - man]. Missing: ${missing.slice(0, 5).join(', ')}`,
      });
    }
  }

  return findings;
}

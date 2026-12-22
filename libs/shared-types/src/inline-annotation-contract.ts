const INLINE_ANNOTATION_FENCE_PATTERN = /```inline-annotation\s*\n([\s\S]*?)```/i;
const CLOSING_POEM_RULE_PATTERN = /\bclosing poem\b|結語詩|结语诗/i;
const SEPARATE_POEM_LINES_PATTERN = /<poem line \d+ in pinyin>\s*<poem line \d+ in English translation>|\bclosing poem\b[^\n]*\bwith separate Chinese,\s*pinyin,\s*(?:and\s+)?English(?: translation)?\s+lines\b/i;

export function rulesTextRequiresInlineAnnotation(rules?: string): boolean {
  if (!rules?.trim()) {
    return false;
  }
  return INLINE_ANNOTATION_FENCE_PATTERN.test(rules);
}

export function extractInlineAnnotationSample(rules?: string): string | null {
  if (!rules?.trim()) {
    return null;
  }
  const match = rules.match(INLINE_ANNOTATION_FENCE_PATTERN);
  if (!match) {
    return null;
  }
  const firstLine = match[1]
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine ?? null;
}

export function rulesTextRequiresSeparateClosingPoemLines(rules?: string): boolean {
  return !!rules && CLOSING_POEM_RULE_PATTERN.test(rules) && SEPARATE_POEM_LINES_PATTERN.test(rules);
}

const INLINE_ANNOTATION_FORMAT_LINES = [
  '- After each Chinese word or phrase, write it inline as: 汉字 [pinyin - english].',
  '- Keep the Chinese word and its bracket annotation on the same line.',
  '- Do not put pinyin above or below the characters.',
  '- Do not use <ruby>, <rt>, or a separate pinyin line.',
  '- Do not put one word on each line. Keep each sentence as continuous text.',
  '- Leave code blocks unchanged. Do not annotate English words or punctuation.',
] as const;

export const SEALED_INLINE_ANNOTATION_CONTRACT_LINES = [
  ...INLINE_ANNOTATION_FORMAT_LINES,
  '- Use inline annotations throughout the visible text, including Chinese titles, headings, grammar tables, diagram labels outside code blocks, and poems. For example: “把” [bǎ - disposal marker] and “的”字结构 [de zì jié gòu - de-structure].',
  '- If a rule requests separate Chinese, pinyin, and English lines, replace the separate pronunciation and translation lines with inline annotations while preserving the section content. For a poem, preserve its title, requested script, and individual verse lines. Example verse: 春風 [chūn fēng - spring breeze] 拂 [fú - brush] 柳 [liǔ - willow]。',
] as const;

export function resolveSealedInlineAnnotationContractLines(rules?: string): readonly string[] {
  if (!rulesTextRequiresSeparateClosingPoemLines(rules)) {
    return SEALED_INLINE_ANNOTATION_CONTRACT_LINES;
  }

  return [
    '- The inline annotation requirements below apply to the entire document outside the explicitly requested Closing Poem section.',
    ...INLINE_ANNOTATION_FORMAT_LINES,
    '- Annotate Chinese titles, headings, grammar tables and diagram labels outside code blocks and the Closing Poem section. Example: “把” [bǎ - disposal marker].',
    '- Use the requested separate Chinese, pinyin, and English lines in the Closing Poem section. Preserve its title, script, and verse lines in the requested format. Mark the section with a Closing Poem (結語詩 or 结语诗) heading.',
  ];
}

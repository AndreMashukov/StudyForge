const INLINE_ANNOTATION_FENCE_PATTERN = /```inline-annotation\s*\n([\s\S]*?)```/i;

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

export const SEALED_INLINE_ANNOTATION_CONTRACT_LINES = [
  '- After each Chinese word or phrase, write it inline as: 汉字 [pinyin - english].',
  '- Keep the Chinese word and its bracket annotation on the same line.',
  '- Do not put pinyin above or below the characters.',
  '- Do not use <ruby>, <rt>, or a separate pinyin line.',
  '- Do not put one word on each line. Keep each sentence as continuous text.',
  '- Leave code blocks unchanged. Do not annotate English words or punctuation.',
  '- Use inline annotations throughout the visible text, including Chinese titles, headings, grammar tables, diagram labels outside code blocks, and poems. For example: “把” [bǎ - disposal marker] and “的”字结构 [de zì jié gòu - de-structure].',
  '- If a rule requests separate Chinese, pinyin, and English lines, replace the separate pronunciation and translation lines with inline annotations while preserving the section content. For a poem, preserve its title, requested script, and individual verse lines. Example verse: 春風 [chūn fēng - spring breeze] 拂 [fú - brush] 柳 [liǔ - willow]。',
] as const;

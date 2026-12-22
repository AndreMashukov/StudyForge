import { describe, expect, it } from 'vitest';
import { FlashcardPromptBuilder } from './flashcard-prompt-builder';

const rules = 'Use simplified Chinese on the front, with emojis and H2 headings. Put Pinyin and English in H3 sections on the back.';
const descriptionRules = 'Use an H2 for the word and seven pronunciation sections per syllable.';

describe('flashcard custom formatting prompts', () => {
  it('uses the requested language to guide term planning', () => {
    const prompt = FlashcardPromptBuilder.buildFlashcardPlanPrompt({ content: 'Python closures', rules });
    expect(prompt).toContain(rules);
    expect(prompt).toContain('Select terms that support the requested card format and language');
  });

  it('allows the custom headings and full description format even for general study material', () => {
    const prompt = FlashcardPromptBuilder.buildFlashcardBatchExpandPrompt({
      content: 'Python closures',
      rules,
      descriptionRules,
      slots: [{ index: 0, term: '闭包' }],
    });
    expect(prompt).toContain(rules);
    expect(prompt).toContain(descriptionRules);
    expect(prompt).toContain('h1, h2, h3, h4');
    expect(prompt).toContain('including every requested section');
    expect(prompt).not.toContain('Keep descriptions compact');
  });
});

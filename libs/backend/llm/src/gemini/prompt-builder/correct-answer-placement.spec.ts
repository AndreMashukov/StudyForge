import { describe, expect, it } from 'vitest';
import type { ScrapedContent } from '@shared-types';
import { DiagramQuizPromptBuilder } from './diagram-quiz-prompt-builder';
import { QuizPromptBuilder } from './quiz-prompt-builder';

const content: ScrapedContent = {
  title: 'Errors as values',
  content: 'Readers return structured failure values instead of raising exceptions.',
  wordCount: 9,
};

/** Every example `"correctAnswer": N` in a prompt. */
function exampleAnswerIndexes(prompt: string): number[] {
  return [...prompt.matchAll(/"correctAnswer":\s*(\d)/g)].map((match) =>
    Number(match[1]),
  );
}

/** The old prompts named a random letter per question, e.g. "Q1-D, Q2-B". */
const RANDOM_POSITION_PATTERN = /Q1-[A-D]/;

describe('quiz prompt: correct answer placement', () => {
  it.each([
    ['without domain rules', undefined],
    ['with domain rules', 'Make the questions hard'],
  ])('asks for the correct answer first, %s', (_label, additionalPrompt) => {
    const prompt = QuizPromptBuilder.buildQuizPrompt(content, additionalPrompt);
    expect(prompt).toContain('CORRECT ANSWER PLACEMENT');
    expect(prompt).toContain('the FIRST option (index 0) MUST be the correct answer');
    expect(prompt).toContain('Set "correctAnswer": 0 for EVERY question');
    expect(prompt).not.toMatch(RANDOM_POSITION_PATTERN);
    expect(prompt).not.toContain('ANSWER DISTRIBUTION');
  });

  it('only shows examples with the correct answer at index 0', () => {
    const indexes = exampleAnswerIndexes(QuizPromptBuilder.buildQuizPrompt(content));
    expect(indexes.length).toBeGreaterThan(0);
    expect(indexes.every((index) => index === 0)).toBe(true);
  });
});

describe('diagram quiz prompts: correct answer placement', () => {
  it.each([
    ['default', undefined],
    ['custom rules', 'Focus on sequence diagrams'],
  ])('one-shot prompt (%s) asks for the correct diagram first', (_label, additionalPrompt) => {
    const prompt = DiagramQuizPromptBuilder.buildDiagramQuizPrompt(content, additionalPrompt);
    expect(prompt).toContain('CORRECT ANSWER PLACEMENT');
    expect(prompt).toContain('`correctAnswer` MUST be 0');
    expect(prompt).not.toMatch(RANDOM_POSITION_PATTERN);
    const indexes = exampleAnswerIndexes(prompt);
    expect(indexes.length).toBeGreaterThan(0);
    expect(indexes.every((index) => index === 0)).toBe(true);
  });

  it('plan prompt asks for the correct option plan first', () => {
    const prompt = DiagramQuizPromptBuilder.buildDiagramQuizQuestionPlanPrompt(
      content,
      undefined,
      6,
    );
    expect(prompt).toContain('CORRECT ANSWER PLACEMENT');
    expect(prompt).toContain('`optionPlans[0]` is the correct option');
    expect(prompt).not.toMatch(RANDOM_POSITION_PATTERN);
    expect(exampleAnswerIndexes(prompt).every((index) => index === 0)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import type { ScrapedContent } from '@shared-types';
import { DiagramQuizPromptBuilder } from './diagram-quiz-prompt-builder';
import { MatchQuizPromptBuilder } from './match-quiz-prompt-builder';
import { buildQuizMathInstruction } from './quiz-math-prompt-builder';
import { QuizPromptBuilder } from './quiz-prompt-builder';
import { SequenceQuizPromptBuilder } from './sequence-quiz-prompt-builder';

const content: ScrapedContent = {
  title: 'Derivatives',
  content: 'The derivative of x squared is 2x.',
  wordCount: 8,
};
const MARKER = '**FORMULAS (only when the source material uses maths):**';

describe('buildQuizMathInstruction', () => {
  it('asks for LaTeX between dollar signs, doubled backslashes in JSON, and plain text without maths', () => {
    const text = buildQuizMathInstruction();
    expect(text).toContain('$\\frac{a}{b}$');
    expect(text).toContain('`"What is $\\\\frac{a}{b}$?"`');
    expect(text).toContain('`\\$`');
    expect(text).toContain('If the material has no maths, write plain text');
    expect(text).toContain('Use `$$...$$` only inside `question`');
  });

  it('keeps formulas out of diagrams for diagram quizzes', () => {
    const text = buildQuizMathInstruction({ scope: 'question-and-hint' });
    expect(text).toContain('ONLY in `question` and `hint`');
    expect(text).toContain('NEVER put a formula in a diagram');
    expect(text).not.toContain('Use `$$...$$`');
  });
});

describe('quiz prompts include the formula instruction', () => {
  it('regular quiz', () => {
    expect(QuizPromptBuilder.buildQuizPrompt(content, undefined, [0, 1, 2])).toContain(MARKER);
    expect(QuizPromptBuilder.buildQuizPrompt(content, 'Hard questions', [0, 1, 2])).toContain(MARKER);
  });

  it('sequence quiz, with and without custom rules', () => {
    expect(SequenceQuizPromptBuilder.buildSequenceQuizPrompt(content)).toContain(MARKER);
    expect(SequenceQuizPromptBuilder.buildSequenceQuizPrompt(content, 'Short steps')).toContain(MARKER);
  });

  it('match quiz, with and without custom rules', () => {
    expect(MatchQuizPromptBuilder.buildMatchQuizPrompt(content)).toContain(MARKER);
    expect(MatchQuizPromptBuilder.buildMatchQuizPrompt(content, 'Pair terms')).toContain(MARKER);
  });

  it('diagram quiz and its plan pass, for the question and hint only', () => {
    const full = DiagramQuizPromptBuilder.buildDiagramQuizPrompt(content, undefined, [0, 1, 2]);
    const plan = DiagramQuizPromptBuilder.buildDiagramQuizQuestionPlanPrompt(content, undefined, [0, 1, 2], 3);
    for (const prompt of [full, plan]) {
      expect(prompt).toContain(MARKER);
      expect(prompt).toContain('NEVER put a formula in a diagram');
    }
  });
});

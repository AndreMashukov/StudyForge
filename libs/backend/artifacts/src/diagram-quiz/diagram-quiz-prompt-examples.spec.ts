import { describe, expect, it } from 'vitest';
import type { DiagramQuizQuestion } from '@shared-types';
import { DiagramQuizPromptBuilder } from '@study-forge/backend-llm/llm/prompt-builder';
import type { ArtifactAgentContext } from '../artifact-definition';
import { diagramQuizMermaidGate } from './diagram-quiz-gates';

const content = {
  title: 'Slow start',
  content: 'After a timeout, the sender starts again with one segment.',
  wordCount: 10,
};
const context: ArtifactAgentContext = {
  artifactKind: 'diagramQuiz',
  userId: 'user',
  directoryId: 'directory',
  recordId: 'quiz',
  jobId: 'job',
  title: content.title,
  documentIds: ['doc'],
  enhancedPrompt: '',
  appliedRuleIds: [],
  sourceContent: content,
};
const oneShot = DiagramQuizPromptBuilder.buildDiagramQuizPrompt(content);
const batch = DiagramQuizPromptBuilder.buildDiagramQuizDiagramBatchPrompt({
  content,
  title: 'Quiz',
  questions: [
    {
      index: 0,
      question: 'What follows a timeout?',
      correctAnswer: 0,
      optionPlans: ['A', 'B', 'C', 'D'],
    },
  ],
});

/** The questions that a prompt shows as an example. */
function exampleQuestions(prompt: string): DiagramQuizQuestion[] {
  const examples = prompt.matchAll(/"diagrams": (\[\n[\s\S]*?\n\s*\])/g);
  return [...examples].map(([, diagrams], index) => ({
    question: `Example ${index + 1}`,
    diagrams: JSON.parse(diagrams),
    correctAnswer: 0,
  }));
}

describe('diagram quiz prompts', () => {
  it.each([
    ['one-shot', oneShot, 2],
    ['batch', batch, 1],
  ])(
    '%s: the example options pass our own gate',
    async (_name, prompt, count) => {
      const questions = exampleQuestions(prompt);
      expect(questions).toHaveLength(count);
      await expect(
        diagramQuizMermaidGate.run({ title: 'Examples', questions }, context),
      ).resolves.toEqual([]);
    },
  );

  it.each([
    ['one-shot', oneShot],
    [
      'one-shot with custom rules',
      DiagramQuizPromptBuilder.buildDiagramQuizPrompt(
        content,
        'Use sequence diagrams',
      ),
    ],
    [
      'plan with custom rules',
      DiagramQuizPromptBuilder.buildDiagramQuizQuestionPlanPrompt(
        content,
        'Use sequence diagrams',
        5,
      ),
    ],
  ])('%s: says how to write hints', (_name, prompt) => {
    expect(prompt).toContain(
      DiagramQuizPromptBuilder.getHintRulesExcerpt(),
    );
  });

  it.each([
    ['one-shot', oneShot],
    [
      'one-shot with custom rules',
      DiagramQuizPromptBuilder.buildDiagramQuizPrompt(
        content,
        'Use sequence diagrams',
      ),
    ],
    [
      'plan',
      DiagramQuizPromptBuilder.buildDiagramQuizQuestionPlanPrompt(
        content,
        'Use sequence diagrams',
        5,
      ),
    ],
    ['batch', batch],
    ['repair', DiagramQuizPromptBuilder.getDiagramSyntaxRulesExcerpt()],
  ])(
    '%s: names the label limit and asks for two differences',
    (_name, prompt) => {
      expect(prompt).toMatch(/2 to 4 words and (at most )?28 characters/);
      expect(prompt).toMatch(/Learners see one option at a time/);
      expect(prompt).toMatch(/at least two (visible )?labels/);
    },
  );
});

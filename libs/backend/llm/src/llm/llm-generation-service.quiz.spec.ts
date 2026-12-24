import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrapedContent } from '@shared-types';

const { resolveTextRouteMock, generateExternalProviderTextMock, geminiGenerateQuizMock } =
  vi.hoisted(() => ({
    resolveTextRouteMock: vi.fn(),
    generateExternalProviderTextMock: vi.fn(),
    geminiGenerateQuizMock: vi.fn(),
  }));

vi.mock('firebase-functions', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('./llm-text-runner', () => ({
  resolveTextRoute: resolveTextRouteMock,
  generateExternalProviderText: generateExternalProviderTextMock,
}));

vi.mock('../gemini', async () => {
  const actual = await vi.importActual<typeof import('../gemini')>('../gemini');
  return {
    ...actual,
    GeminiService: { generateQuiz: geminiGenerateQuizMock },
  };
});

vi.mock('@study-forge/backend-artifacts/flashcards/flashcard-chunked-generator', () => ({
  generateFlashcardsChunked: vi.fn(),
}));

vi.mock('@study-forge/backend-artifacts/diagram-quiz/diagram-quiz-chunked-generator', () => ({
  generateDiagramQuizChunked: vi.fn(),
}));

import { LlmGenerationService } from './llm-generation-service';

const content: ScrapedContent = {
  title: 'Resilient coordinator',
  content: 'Readers return failures as values instead of raising exceptions.',
  wordCount: 9,
};

const CORRECT = 'It returns structured values indicating failure without raising exceptions.';
const WRONG = [
  'It raises exceptions that abort the entire investigation immediately.',
  'It silently ignores failed readers and proceeds with available data only.',
  'It retries failed readers indefinitely until they produce valid results.',
];

function quizWithCorrectFirst(questionCount: number) {
  return {
    title: 'Quiz',
    questions: Array.from({ length: questionCount }, (_, index) => ({
      question: `Question ${index}?`,
      options: [`${CORRECT} ${index}`, ...WRONG],
      correctAnswer: 0,
      hint: `Hint ${index}`,
    })),
  };
}

describe('LlmGenerationService.generateQuiz', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Math.random() === 0 makes Fisher–Yates rotate [0,1,2,3] to [1,2,3,0]:
    // the correct option (old index 0) always lands at index 3.
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shuffles external-provider quizzes and keeps the answer key on the correct option', async () => {
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'Qwen/Qwen3.8-Flash', providerType: 'together' } },
      usesExternalProvider: true,
    });
    generateExternalProviderTextMock.mockResolvedValue(
      JSON.stringify(quizWithCorrectFirst(10)),
    );

    const quiz = await LlmGenerationService.generateQuiz('user-1', content);

    expect(quiz.questions).toHaveLength(10);
    quiz.questions.forEach((question, index) => {
      expect(question.correctAnswer).toBe(3);
      expect(question.options[question.correctAnswer]).toBe(`${CORRECT} ${index}`);
      expect(question.hint).toBe(`Hint ${index}`);
    });
  });

  it('sends the external provider a prompt that asks for the correct answer first', async () => {
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'Qwen/Qwen3.8-Flash', providerType: 'together' } },
      usesExternalProvider: true,
    });
    generateExternalProviderTextMock.mockResolvedValue(
      JSON.stringify(quizWithCorrectFirst(1)),
    );

    await LlmGenerationService.generateQuiz('user-1', content, 'Make it hard');

    const prompt: string = generateExternalProviderTextMock.mock.calls[0][1];
    expect(prompt).toContain('CORRECT ANSWER PLACEMENT');
    expect(prompt).toContain('Make it hard');
    expect(prompt).not.toMatch(/Q1-[A-D]/);
  });

  it('shuffles Gemini quizzes too', async () => {
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'gemini-pro-latest', providerType: 'gemini' } },
      usesExternalProvider: false,
    });
    geminiGenerateQuizMock.mockResolvedValue(quizWithCorrectFirst(3));

    const quiz = await LlmGenerationService.generateQuiz('user-1', content);

    expect(geminiGenerateQuizMock).toHaveBeenCalledOnce();
    quiz.questions.forEach((question, index) => {
      expect(question.correctAnswer).toBe(3);
      expect(question.options[question.correctAnswer]).toBe(`${CORRECT} ${index}`);
    });
  });
});

describe('diagram quiz source excerpts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'diagram-model', providerType: 'together' } },
      usesExternalProvider: true,
    });
  });

  it('includes relevant late source passages and no stored key or hint for the critic', async () => {
    const fact = 'The benchmark used 990 tokens for graph memory.';
    generateExternalProviderTextMock.mockResolvedValue('{"items":[]}');

    await LlmGenerationService.runDiagramQuizCritic('user-1', {
      sourceContent: { ...content, content: `${'Irrelevant introduction. '.repeat(800)}${fact}` },
      draft: { title: 'Diagram quiz', questions: [{
        question: 'Which benchmark diagram shows graph memory tokens?',
        diagrams: ['A', 'B', 'C', 'D'],
        correctAnswer: 0,
        hint: 'Do not show this hint',
      }] },
    });

    const prompt: string = generateExternalProviderTextMock.mock.calls[0][1];
    expect(prompt).toContain(fact);
    expect(prompt).toContain('"questionId":"quiz_item_1"');
    expect(prompt).not.toContain('correctAnswer');
    expect(prompt).not.toContain('Do not show this hint');
  });

  it('does not split a Unicode character at the diagram rebalance excerpt limit', async () => {
    const prefix = 'a'.repeat(7999);
    const diagrams: [string, string, string, string] = ['A', 'B', 'C', 'D'];
    generateExternalProviderTextMock.mockResolvedValue(JSON.stringify({ diagrams }));

    await LlmGenerationService.rebalanceDiagramQuizQuestion('user-1', {
      sourceContent: { ...content, content: `${prefix}🧑after` },
      questionText: 'Question',
      correctAnswer: 0,
      diagrams,
      validationError: 'Uneven diagram complexity',
      syntaxRules: 'Use Mermaid syntax.',
    });

    const prompt: string = generateExternalProviderTextMock.mock.calls[0][1];
    expect(prompt).toContain(`Source excerpt (truncated):\n${prefix}\n`);
    expect(prompt).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrapedContent } from '@shared-types';

const { resolveTextRouteMock, generateExternalProviderTextMock, generateDiagramQuizDirectMock } =
  vi.hoisted(() => ({
    resolveTextRouteMock: vi.fn(),
    generateExternalProviderTextMock: vi.fn(),
    generateDiagramQuizDirectMock: vi.fn(),
  }));

vi.mock('firebase-functions/v2', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('@study-forge/backend-llm/llm/llm-text-runner', () => ({
  resolveTextRoute: resolveTextRouteMock,
  generateExternalProviderText: generateExternalProviderTextMock,
}));

vi.mock('@study-forge/backend-llm/llm', async () => {
  const shuffle = await vi.importActual<
    typeof import('@study-forge/backend-llm/llm/answer-option-shuffle')
  >('@study-forge/backend-llm/llm/answer-option-shuffle');
  return {
    generateDiagramQuizDirect: generateDiagramQuizDirectMock,
    shuffleDiagramQuizResponseOptions: shuffle.shuffleDiagramQuizResponseOptions,
  };
});

import { generateDiagramQuizChunked } from './diagram-quiz-chunked-generator';

const content: ScrapedContent = {
  title: 'Resilient coordinator',
  content: 'Readers return failures as values.',
  wordCount: 6,
};

const QUESTION_COUNT = 5;

function correctDiagram(index: number): string {
  return `flowchart TD\n  Q${index}[correct ${index}]`;
}

function wrongDiagram(index: number, option: number): string {
  return `flowchart TD\n  Q${index}[wrong ${index}-${option}]`;
}

const OPTION_PLANS = ['correct plan', 'wrong plan 1', 'wrong plan 2', 'wrong plan 3'];

function planJson(optionPlans = OPTION_PLANS): string {
  return JSON.stringify({
    title: 'Diagram quiz',
    questions: Array.from({ length: QUESTION_COUNT }, (_, index) => ({
      question: `Question ${index}?`,
      correctAnswer: 0,
      optionPlans,
      hint: `Hint ${index}`,
      knowledge: {
        subjectName: 'Errors',
        knowledgeDomainName: 'Architecture',
        topicTags: ['errors-as-values'],
      },
    })),
  });
}

/** Answer a diagram batch prompt with diagrams for each "Question index N" it lists. */
function batchJson(prompt: string): string {
  const indexes = [...prompt.matchAll(/Question index (\d+):/g)].map((match) =>
    Number(match[1]),
  );
  return JSON.stringify({
    questions: indexes.map((index) => ({
      index,
      diagrams: [
        correctDiagram(index),
        wrongDiagram(index, 1),
        wrongDiagram(index, 2),
        wrongDiagram(index, 3),
      ],
    })),
  });
}

describe('generateDiagramQuizChunked', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Math.random() === 0 makes Fisher–Yates rotate [0,1,2,3] to [1,2,3,0]:
    // the correct diagram (old index 0) always lands at index 3.
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('strips model tooltips before any generated option can be persisted', async () => {
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'gemini-test', providerType: 'gemini' } },
      usesExternalProvider: false,
    });
    const diagrams = ['flowchart TD\n  A[Start] --> B[End]\n  click B "#" "This option is wrong"', 'B', 'C', 'D'];
    generateDiagramQuizDirectMock.mockResolvedValue({ title: 'Quiz', questions: [{ question: 'Which?', diagrams, correctAnswer: 0 }] });
    const result = await generateDiagramQuizChunked('user-1', content);
    expect(result.questions[0].diagrams[result.questions[0].correctAnswer]).toBe('flowchart TD\n  A[Start] --> B[End]');
  });

  it('shuffles external-provider diagrams and keeps the answer key on the correct diagram', async () => {
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'Qwen/Qwen3.8-Flash', providerType: 'together' } },
      usesExternalProvider: true,
    });
    generateExternalProviderTextMock.mockImplementation(
      async (_ctx: unknown, prompt: string, _config: unknown, _log: string, options: { flow: string }) =>
        options.flow === 'diagramQuiz.plan' ? planJson() : batchJson(prompt),
    );

    const quiz = await generateDiagramQuizChunked('user-1', content);

    expect(quiz.questions).toHaveLength(QUESTION_COUNT);
    quiz.questions.forEach((question, index) => {
      expect(question.correctAnswer).toBe(3);
      expect(question.diagrams[question.correctAnswer]).toBe(correctDiagram(index));
      expect(question.hint).toBe(`Hint ${index}`);
    });
  });

  it('asks the plan step for the correct option first', async () => {
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'Qwen/Qwen3.8-Flash', providerType: 'together' } },
      usesExternalProvider: true,
    });
    generateExternalProviderTextMock.mockImplementation(
      async (_ctx: unknown, prompt: string, _config: unknown, _log: string, options: { flow: string }) =>
        options.flow === 'diagramQuiz.plan' ? planJson() : batchJson(prompt),
    );

    await generateDiagramQuizChunked('user-1', content);

    const planPrompt: string = generateExternalProviderTextMock.mock.calls[0][1];
    expect(planPrompt).toContain('CORRECT ANSWER PLACEMENT');
    expect(planPrompt).not.toMatch(/Q1-[A-D]/);
  });

  it('shuffles Gemini direct diagram quizzes too, moving labels with diagrams', async () => {
    resolveTextRouteMock.mockResolvedValue({
      resolution: { route: { model: 'gemini-pro-latest', providerType: 'gemini' } },
      usesExternalProvider: false,
    });
    generateDiagramQuizDirectMock.mockResolvedValue({
      title: 'Direct quiz',
      questions: [
        {
          question: 'Which diagram?',
          diagrams: [correctDiagram(0), wrongDiagram(0, 1), wrongDiagram(0, 2), wrongDiagram(0, 3)],
          diagramLabels: ['correct label', 'label 1', 'label 2', 'label 3'],
          correctAnswer: 0,
          hint: 'Trace the arrows',
        },
      ],
    });

    const quiz = await generateDiagramQuizChunked('user-1', content, 'Custom rules');

    expect(generateDiagramQuizDirectMock).toHaveBeenCalledWith(
      content,
      'Custom rules',
      'gemini-pro-latest',
    );
    const [question] = quiz.questions;
    expect(question.correctAnswer).toBe(3);
    expect(question.diagrams[3]).toBe(correctDiagram(0));
    expect(question.diagramLabels?.[3]).toBe('correct label');
  });

  describe('when the model returns an unusable answer', () => {
    const READABLE_MESSAGE =
      'The AI returned a quiz in the wrong format. Please generate it again.';
    const FIVE_OPTIONS = planJson([...OPTION_PLANS, 'wrong plan 4']);

    /** Answer each plan request with the next text, and every diagram batch correctly. */
    function answerPlansWith(...plans: string[]): void {
      generateExternalProviderTextMock.mockImplementation(
        async (_ctx: unknown, prompt: string, _config: unknown, _log: string, options: { flow: string }) =>
          options.flow === 'diagramQuiz.plan' ? plans.shift() : batchJson(prompt),
      );
    }

    function callsFor(flow: string) {
      return generateExternalProviderTextMock.mock.calls.filter(
        ([, , , , options]) => options.flow === flow,
      );
    }

    beforeEach(() => {
      resolveTextRouteMock.mockResolvedValue({
        resolution: {
          route: { model: 'MiniMaxAI/MiniMax-M3.1-Flash', providerType: 'together' },
        },
        usesExternalProvider: true,
      });
    });

    it('uses a plan that lists the wrong options twice, without asking again', async () => {
      answerPlansWith(planJson([...OPTION_PLANS, ...OPTION_PLANS.slice(1)]));

      const quiz = await generateDiagramQuizChunked('user-1', content);

      expect(callsFor('diagramQuiz.plan')).toHaveLength(1);
      expect(quiz.questions).toHaveLength(QUESTION_COUNT);
      quiz.questions.forEach((question, index) => {
        expect(question.diagrams).toHaveLength(4);
        expect(question.diagrams[question.correctAnswer]).toBe(correctDiagram(index));
      });
    });

    it('plans once more with the strict prompt when there are too many options', async () => {
      answerPlansWith(FIVE_OPTIONS, planJson());

      const quiz = await generateDiagramQuizChunked('user-1', content, 'Folder rules');

      const [first, second, ...others] = callsFor('diagramQuiz.plan');
      expect(others).toHaveLength(0);
      expect(first[1]).not.toContain('STRICT MODE');
      expect(first[2]).not.toHaveProperty('temperature');
      expect(second[1]).toContain('STRICT MODE');
      expect(second[1]).toContain('Folder rules');
      expect(second[2]).toHaveProperty('temperature', 0.2);
      expect(quiz.questions).toHaveLength(QUESTION_COUNT);
    });

    it('stops with a readable error when the second plan is unusable too', async () => {
      answerPlansWith(FIVE_OPTIONS, FIVE_OPTIONS);

      await expect(generateDiagramQuizChunked('user-1', content)).rejects.toThrow(
        READABLE_MESSAGE,
      );
      expect(callsFor('diagramQuiz.plan')).toHaveLength(2);
      expect(callsFor('diagramQuiz.batch')).toHaveLength(0);
    });

    it('leaves provider errors to the generation job instead of planning again', async () => {
      const providerError = new Error('Together API error 503: upstream unavailable');
      generateExternalProviderTextMock.mockRejectedValue(providerError);

      await expect(generateDiagramQuizChunked('user-1', content)).rejects.toBe(providerError);
      expect(generateExternalProviderTextMock).toHaveBeenCalledTimes(1);
    });

    it('stops with a readable error when the diagrams stay unusable', async () => {
      generateExternalProviderTextMock.mockImplementation(
        async (_ctx: unknown, _prompt: string, _config: unknown, _log: string, options: { flow: string }) =>
          options.flow === 'diagramQuiz.plan'
            ? planJson()
            : JSON.stringify({ questions: [{ index: 0, diagrams: ['flowchart TD'] }] }),
      );

      await expect(generateDiagramQuizChunked('user-1', content)).rejects.toThrow(
        READABLE_MESSAGE,
      );
    });
  });
});

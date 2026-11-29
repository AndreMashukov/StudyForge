import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getStatisticsOverviewFromFirestore,
  getStatisticsQuizDetailFromFirestore,
  getStatisticsQuizPerformanceFromFirestore,
  pageFromAttemptScan,
} from './statisticsFirestore';

interface IRequest {
  path: string;
  constraints: unknown[];
}
const mocks = vi.hoisted(() => ({ getDocs: vi.fn(), getDoc: vi.fn() }));
vi.mock('../config/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  collection: vi.fn((_db, ...path: string[]) => path.join('/')),
  doc: vi.fn((_db, ...path: string[]) => path.join('/')),
  query: vi.fn(
    (path: string, ...constraints: unknown[]): IRequest => ({
      path,
      constraints,
    }),
  ),
  where: vi.fn((field, operator, value) => ({ field, operator, value })),
  orderBy: vi.fn((field, direction) => ({ field, direction })),
  limit: vi.fn((value) => ({ limit: value })),
  getDocs: mocks.getDocs,
  getDoc: mocks.getDoc,
}));
const answer = {
  questionIndex: 0,
  questionText: 'Choose the right record',
  selectedAnswer: 0,
  correctAnswer: 1,
  isCorrect: false,
  knowledge: {},
};
const attempt = {
  userId: 'u',
  quizId: 'q',
  quizType: 'quiz',
  date: '2026-11-14',
  completedAt: new Date('2026-11-14T10:00:00Z'),
  startedAt: new Date('2026-11-14T09:00:00Z'),
  answers: [answer],
  documentIds: [],
  score: 0,
  percentage: 0,
  totalQuestions: 1,
  durationMs: 10,
};
const range = { startDate: '2026-11-01', endDate: '2026-11-14' };
function attempts(rows: object[]) {
  mocks.getDocs.mockImplementation(async (request: IRequest | string) => ({
    docs: (typeof request === 'string' ? request : request.path).endsWith(
      'quizAttempts',
    )
      ? rows.map((row, i) => ({ id: String(i), data: () => row }))
      : [],
  }));
}

describe('Progress Firestore reads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    attempts([attempt]);
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        title: 'Access rules',
        questions: [
          {
            question: answer.questionText,
            options: ['Pending invitation', 'Practice membership'],
          },
        ],
      }),
    });
  });
  it('resolves quiz text in the overview and detail and excludes flashcard and interaction reads', async () => {
    const overview = await getStatisticsOverviewFromFirestore(
      'u',
      range,
      undefined,
      100,
    );
    expect(overview.recentFailures[0].selectedAnswerLabel).toBe(
      'Pending invitation',
    );
    expect(overview.recentFailures[0].correctAnswerLabel).toBe(
      'Practice membership',
    );
    expect(overview.flashcardFailures).toEqual([]);
    const reads: IRequest[] = mocks.getDocs.mock.calls.map((call) =>
      typeof call[0] === 'string'
        ? { path: call[0], constraints: [] }
        : call[0],
    );
    expect(reads.some((read) => /flashcard|interaction/i.test(read.path))).toBe(
      false,
    );
    // One attempt scan serves both the metrics and the listed page.
    const attemptReads = reads.filter((read) => read.path.endsWith('quizAttempts'));
    expect(attemptReads).toHaveLength(1);
    expect(
      attemptReads[0].constraints.some(
        (constraint) =>
          typeof constraint === 'object' &&
          constraint !== null &&
          'limit' in constraint &&
          constraint.limit === 501,
      ),
    ).toBe(true);
    const detail = await getStatisticsQuizDetailFromFirestore('u', {
      ...range,
      quizType: 'quiz',
      quizId: 'q',
    });
    expect(detail.failedQuestions[0].correctAnswerLabel).toBe(
      'Practice membership',
    );
  });
  it('enriches match failures with readable pairs and groups repeat misses', async () => {
    const row = {
      ...attempt,
      quizType: 'matchQuiz',
      answers: [{ ...answer, selectedAnswer: ['o2'], correctAnswer: ['o1'] }],
    };
    attempts([row, { ...row, completedAt: new Date('2026-11-13T10:00:00Z') }]);
    mocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        questions: [
          {
            prompts: [{ id: 'p', text: 'Personal tenant' }],
            options: [
              { id: 'o1', text: 'Tenant record' },
              { id: 'o2', text: 'Auth user' },
            ],
          },
        ],
      }),
    });
    const result = await getStatisticsOverviewFromFirestore('u', range);
    expect(result.recentFailures).toHaveLength(1);
    expect(result.recentFailures[0].repeatedFailureCount).toBe(2);
    expect(result.recentFailures[0].matchPairs).toEqual([
      {
        prompt: 'Personal tenant',
        selectedText: 'Auth user',
        correctText: 'Tenant record',
        isCorrect: false,
      },
    ]);
  });
  it('keeps missing quizzes reviewable without inventing option text', async () => {
    mocks.getDoc.mockResolvedValue({ exists: () => false });
    const result = await getStatisticsOverviewFromFirestore('u', range);
    expect(result.recentFailures[0].questionText).toBe(answer.questionText);
    expect(result.recentFailures[0].selectedAnswerLabel).toBe(
      'Answer text unavailable',
    );
  });

  it('pages the overview from the scan and fetches each quiz and document once, in parallel', async () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({
      ...attempt,
      quizId: `q${index % 2}`,
      documentIds: [`d${index % 3}`],
      completedAt: new Date(`2026-11-1${index}T10:00:00Z`),
    }));
    attempts(rows);
    let inFlight = 0;
    let maxInFlight = 0;
    mocks.getDoc.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { exists: () => true, data: () => ({ title: 'T', questions: [] }) };
    });

    const overview = await getStatisticsOverviewFromFirestore('u', range, undefined, 2);
    expect(overview.attempts).toHaveLength(2);
    expect(overview.hasMoreAttempts).toBe(true);
    expect(overview.nextAttemptCursor?.attemptId).toBe(overview.attempts[1].id);

    const fetched = mocks.getDoc.mock.calls.map((call) => String(call[0]));
    expect(new Set(fetched).size).toBe(fetched.length);
    expect(maxInFlight).toBeGreaterThan(1);
  });

  it('does not build failures for the Performance tab', async () => {
    const performance = await getStatisticsQuizPerformanceFromFirestore('u', range);
    expect(performance.recentFailures).toEqual([]);
    expect(performance.quizzes).toHaveLength(1);
  });
});

describe('pageFromAttemptScan', () => {
  const stored = (id: string, day: number) => ({
    id,
    completedAtDate: new Date(`2026-11-${String(day).padStart(2, '0')}T10:00:00Z`),
  });

  it('slices the scan and points the cursor at the last listed attempt', () => {
    const scan = { attempts: [stored('a', 3), stored('b', 2), stored('c', 1)], hasMore: false };
    // The page helper only reads id and completedAtDate.
    const page = pageFromAttemptScan(scan as never, 2);
    expect(page.attempts.map((item) => item.id)).toEqual(['a', 'b']);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toEqual({ attemptId: 'b', completedAt: '2026-11-02T10:00:00.000Z' });
    expect(pageFromAttemptScan(scan as never, 5)).toEqual({ attempts: scan.attempts, hasMore: false });
  });

  it('keeps hasMore when the scan itself was capped', () => {
    const page = pageFromAttemptScan({ attempts: [stored('a', 1)], hasMore: true } as never, 1);
    expect(page.hasMore).toBe(true);
  });
});

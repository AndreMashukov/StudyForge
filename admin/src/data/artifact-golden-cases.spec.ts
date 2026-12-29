import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARTIFACT_EVALUATION_RUBRIC,
  artifactEvaluationQuizSchema,
  artifactEvaluationSchema,
  artifactGoldenCaseSchema,
  serializeArtifactEvaluationQuiz,
  type IArtifactEvaluationQuiz,
  type IArtifactGoldenLabel,
} from '@shared-types';

vi.mock('server-only', () => ({}));
vi.mock('../auth/session', () => ({
  requireAdminSession: async () => ({ uid: 'admin' }),
}));
vi.mock('./users', () => ({
  getUserById: async (uid: string) => ({ uid, email: `${uid}@example.com` }),
}));
const fixture = vi.hoisted(() => {
  const docs = new Map<string, object>();
  const files = new Map<string, string>();
  const read = (value: unknown, field: string): unknown =>
    field
      .split('.')
      .reduce<unknown>(
        (part, key) =>
          typeof part === 'object' && part !== null
            ? Reflect.get(part, key)
            : undefined,
        value,
      );
  const snapshot = (path: string) => ({
    id: path.slice(path.lastIndexOf('/') + 1),
    exists: docs.has(path),
    data: () => docs.get(path),
    get: (field: string) => read(docs.get(path), field),
  });
  const doc = (path: string) => ({
    path,
    get: async () => snapshot(path),
    update: async (data: object) =>
      void docs.set(path, { ...docs.get(path), ...data }),
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const query = (paths: () => string[]) => ({
    get: async () => ({ docs: paths().map(snapshot) }),
    select: () => query(paths),
    limit: () => query(paths),
    orderBy: (field: string) =>
      query(() =>
        paths().sort((a, b) =>
          String(read(docs.get(b), field)).localeCompare(
            String(read(docs.get(a), field)),
          ),
        ),
      ),
  });
  const collection = (path: string) => ({
    doc: (id: string) => {
      if (!id || id.includes('/')) throw new Error('Not a document ID');
      return doc(`${path}/${id}`);
    },
    ...query(() =>
      [...docs.keys()].filter(
        (key) =>
          key.startsWith(`${path}/`) &&
          !key.slice(path.length + 1).includes('/'),
      ),
    ),
  });
  interface IGettable {
    get: () => Promise<unknown>;
  }
  const db = {
    collection,
    getAll: async (...refs: { path?: string }[]) =>
      refs.flatMap(({ path }) => (path ? [snapshot(path)] : [])),
    runTransaction: async (handler: (transaction: object) => unknown) =>
      handler({
        get: (target: IGettable) => target.get(),
        set: ({ path }: { path: string }, data: object) =>
          void docs.set(path, data),
        update: ({ path }: { path: string }, data: object) =>
          void docs.set(path, { ...docs.get(path), ...data }),
      }),
  };
  const bucket = {
    file: (path: string) => ({
      download: async () => {
        const content = files.get(path);
        if (content === undefined)
          throw Object.assign(new Error('No such object'), { code: 404 });
        return [Buffer.from(content)];
      },
    }),
  };
  return { docs, files, db, bucket };
});
vi.mock('../firebase/admin', () => ({
  getAdminFirestore: () => fixture.db,
  getAdminBucket: () => fixture.bucket,
}));

import {
  findNextGoldenQuestion,
  GoldenDatasetError,
  listGoldenCases,
  listLabeledQuestions,
  listUnlabeledQuestions,
  readGoldenQuestion,
  removeGoldenCase,
  saveGoldenLabel,
} from './artifact-golden-cases';
import { readArtifactEvaluation } from './artifact-evaluations';

const sound: IArtifactGoldenLabel = {
  rightOptions: ['A'],
  tooEasyOptions: [],
  giveawayOptions: [],
  badHint: false,
  breaksInstructions: false,
  unclearQuestion: false,
  note: '',
};

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

interface IQuizOptions {
  user?: string;
  /** The ID of the quiz. */
  record?: string;
  /** Quizzes with the same topic have the same title and questions. */
  topic?: string;
  /** The text of each lesson by its document ID. */
  lessons?: Record<string, string>;
  verdict?: string;
  generationAt?: string;
}

const lessonFile = (user: string, id: string) =>
  `users/${user}/documents/${id}/content.html`;

/** Stores a quiz with two questions, its lessons, and an evaluation with the given name. */
function addQuiz(
  name: string,
  {
    user = 'learner',
    record = name,
    topic = name,
    lessons = { [`lesson-${name}`]: `Text of ${name}` },
    verdict = 'review',
    generationAt = '2026-12-20T00:00:00Z',
  }: IQuizOptions = {},
): void {
  const quiz: IArtifactEvaluationQuiz = {
    title: `Quiz about ${topic}`,
    questions: ['first', 'second'].map((order) => ({
      question: `The ${order} question about ${topic}?`,
      diagrams: ['a', 'b', 'c', 'd'],
      correctAnswer: 0,
      explanation: 'Not shown to the labeler.',
    })),
    documentIds: Object.keys(lessons),
    generationModel: 'generator',
  };
  fixture.docs.set(`users/${user}/diagramQuizzes/${record}`, quiz);
  for (const [id, text] of Object.entries(lessons)) {
    fixture.docs.set(`users/${user}/documents/${id}`, {
      title: `Title of ${id}`,
      contentFormat: 'html',
    });
    fixture.files.set(lessonFile(user, id), `<p>${text}</p>`);
  }
  fixture.docs.set(`artifactEvaluations/${name}`, {
    artifactKind: 'diagramQuiz',
    userId: user,
    recordId: record,
    generationStatus: 'completed',
    rubricVersion: ARTIFACT_EVALUATION_RUBRIC,
    status: 'completed',
    createdAt: generationAt,
    updatedAt: generationAt,
    generationAt,
    attempts: 1,
    result: {
      verdict,
      traceStatus: 'available',
      sourceStatus: 'original',
      lessonHash: sha256(Object.values(lessons).join('\n\n---\n\n')),
      instructions: 'Use short labels.',
      quizHash: sha256(serializeArtifactEvaluationQuiz(quiz)),
      questionCount: 2,
      optionCount: 8,
      gateFailures: [],
      sanitizerChanged: false,
      gatesChecked: true,
      questions: [],
      quality: {},
      trajectory: {},
      inputTokens: 0,
      issues: [],
    },
  });
}

/** Changes some fields of a stored record. */
function change(path: string, fields: object) {
  fixture.docs.set(path, { ...fixture.docs.get(path), ...fields });
}
function changeResult(name: string, fields: object) {
  const path = `artifactEvaluations/${name}`;
  const { result } = artifactEvaluationSchema.parse(fixture.docs.get(path));
  change(path, { result: { ...result, ...fields } });
}

const label = (
  name: string,
  questionIndex = 0,
  changes: Partial<IArtifactGoldenLabel> = {},
) => saveGoldenLabel(name, questionIndex, { ...sound, ...changes });

const casePath = async (name: string, questionIndex = 0) => {
  const question = await readGoldenQuestion(name, questionIndex);
  return `artifactGoldenCases/${question?.caseId}`;
};
const readCase = async (name: string, questionIndex = 0) =>
  artifactGoldenCaseSchema.parse(
    fixture.docs.get(await casePath(name, questionIndex)),
  );
const readSplits = async (...names: string[]) =>
  Promise.all(names.map(async (name) => (await readCase(name)).split));

const queue = async () =>
  (await listUnlabeledQuestions()).map(
    ({ evaluationId, questionIndex }) => `${evaluationId}${questionIndex + 1}`,
  );
/** The question that follows the given one, both written like "quiz1". */
const next = async (after?: string) => {
  const current =
    after &&
    (await readGoldenQuestion(after.slice(0, -1), +after.slice(-1) - 1));
  const found = await findNextGoldenQuestion(
    current ? current.caseId : undefined,
  );
  return found && `${found.evaluationId}${found.questionIndex + 1}`;
};

beforeEach(() => {
  fixture.docs.clear();
  fixture.files.clear();
});

/** What can happen to a quiz that makes it impossible to label, and what the labeler is told. */
const obstacles: [string, (name: string) => void, RegExp][] = [
  [
    'the quiz is gone',
    (name) => fixture.docs.delete(`users/learner/diagramQuizzes/${name}`),
    /deleted this quiz/,
  ],
  [
    'the quiz changed',
    (name) =>
      change(`users/learner/diagramQuizzes/${name}`, { title: 'Another' }),
    /changed this quiz/,
  ],
  [
    'the lesson is gone',
    (name) => fixture.docs.delete(`users/learner/documents/lesson-${name}`),
    /deleted the lesson/,
  ],
  [
    'the file of the lesson is gone',
    (name) => fixture.files.delete(lessonFile('learner', `lesson-${name}`)),
    /deleted the lesson/,
  ],
  [
    'the quiz names a path instead of a lesson',
    (name) => {
      change(`users/learner/diagramQuizzes/${name}`, {
        documentIds: ['x/../../../other/documents/theirs'],
      });
    },
    /deleted the lesson/,
  ],
  [
    'the lesson changed',
    (name) =>
      fixture.files.set(
        lessonFile('learner', `lesson-${name}`),
        '<p>Edited</p>',
      ),
    /no longer the version/,
  ],
  [
    'the evaluation does not name its lesson',
    (name) => changeResult(name, { lessonHash: undefined }),
    /Evaluate the quiz again/,
  ],
  [
    'the evaluation does not name its lesson, which is gone',
    (name) => {
      changeResult(name, { lessonHash: undefined });
      fixture.docs.delete(`users/learner/documents/lesson-${name}`);
    },
    /deleted the lesson/,
  ],
  [
    'the lesson is too long for one record',
    (name) => {
      const text = 'x'.repeat(200_001);
      fixture.files.set(lessonFile('learner', `lesson-${name}`), text);
      changeResult(name, { lessonHash: sha256(text) });
    },
    /too long/,
  ],
  [
    'the instructions were too long for the evaluation',
    (name) => changeResult(name, { instructions: undefined }),
    /too long/,
  ],
];

describe('the questions to label', () => {
  it('keeps a quiz together and starts with the ones that have a reported problem', async () => {
    addQuiz('passed', {
      verdict: 'pass',
      generationAt: '2026-12-27T00:00:00Z',
    });
    addQuiz('old', { generationAt: '2026-12-20T00:00:00Z' });
    addQuiz('new', { generationAt: '2026-12-25T00:00:00Z' });
    expect(await queue()).toEqual([
      'new1',
      'new2',
      'old1',
      'old2',
      'passed1',
      'passed2',
    ]);
  });

  it('lists a quiz once, with its latest evaluation', async () => {
    addQuiz('quiz');
    const evaluation = fixture.docs.get('artifactEvaluations/quiz');
    for (const [id, day] of [
      ['latest', 24],
      ['earlier', 22],
    ])
      fixture.docs.set(`artifactEvaluations/${id}`, {
        ...evaluation,
        createdAt: `2026-12-${day}T00:00:00Z`,
      });
    expect(await queue()).toEqual(['latest1', 'latest2']);
    await label('quiz');
    expect(await queue()).toEqual(['latest2']);
  });

  it('keeps identical quizzes of different learners and lessons apart', async () => {
    addQuiz('first', { topic: 'tea' });
    addQuiz('second', { topic: 'tea' });
    addQuiz('theirs', { topic: 'tea', user: 'other', record: 'first' });
    await label('first');
    expect(await queue()).toEqual([
      'first2',
      'second1',
      'second2',
      'theirs1',
      'theirs2',
    ]);
    const question = await readGoldenQuestion('theirs', 0);
    expect(question).not.toHaveProperty('saved');
    expect(question).toMatchObject({
      owner: 'other@example.com',
      draft: { content: { lessons: [{ content: '<p>Text of theirs</p>' }] } },
    });
  });

  it('asks again about a quiz that changed and was evaluated again', async () => {
    addQuiz('before', { record: 'quiz' });
    await label('before');
    addQuiz('after', { record: 'quiz' });
    expect(await queue()).toEqual(['after1', 'after2']);
    // The label of the earlier version stays.
    expect(await listGoldenCases()).toMatchObject([{ evaluationId: 'before' }]);
  });

  it.each(obstacles)('leaves out a quiz when %s', async (_name, obstruct) => {
    addQuiz('broken', { generationAt: '2026-12-25T00:00:00Z' });
    addQuiz('fine');
    expect(await next()).toBe('broken1');
    obstruct('broken');
    expect(await queue()).toEqual(['fine1', 'fine2']);
    // The page of the broken question goes on from there, too.
    expect(await next('broken1')).toBe('fine1');
  });

  it('goes on after a quiz that cannot be labeled, not with an earlier skipped question', async () => {
    addQuiz('skipped', { generationAt: '2026-12-26T00:00:00Z' });
    addQuiz('broken', { generationAt: '2026-12-25T00:00:00Z' });
    addQuiz('fine');
    fixture.files.delete(lessonFile('learner', 'lesson-broken'));
    expect(await next('broken1')).toBe('fine1');
  });

  it('leaves out single questions without four options', async () => {
    addQuiz('quiz');
    const path = 'users/learner/diagramQuizzes/quiz';
    const quiz = artifactEvaluationQuizSchema.parse(fixture.docs.get(path));
    quiz.questions[0].diagrams.pop();
    fixture.docs.set(path, quiz);
    changeResult('quiz', {
      quizHash: sha256(serializeArtifactEvaluationQuiz(quiz)),
    });
    expect(await queue()).toEqual(['quiz2']);
    expect(await readGoldenQuestion('quiz', 0)).toMatchObject({
      problem: expect.stringContaining('four options'),
    });
  });

  it('goes on after the current question and comes back to skipped ones', async () => {
    addQuiz('b', { generationAt: '2026-12-25T00:00:00Z' });
    addQuiz('a');
    expect(await next()).toBe('b1');
    expect(await next('b1')).toBe('b2');
    await label('b', 1);
    expect(await next('b1')).toBe('a1');
    await label('a', 0);
    await label('a', 1);
    expect(await next('b2')).toBe('b1');
    // Nothing else is left when the last open question is skipped.
    expect(await next('b1')).toBeUndefined();
    await label('b', 0);
    expect(await next()).toBeUndefined();
  });

  it('does not hide a failure to read a lesson', async () => {
    addQuiz('quiz');
    vi.spyOn(fixture.bucket, 'file').mockReturnValueOnce({
      download: () => Promise.reject(new Error('Storage is down')),
    });
    await expect(queue()).rejects.toThrow('Storage is down');
  });
});

describe('readGoldenQuestion', () => {
  it('loads the question with its whole lesson and the instructions of the evaluation', async () => {
    addQuiz('quiz', { lessons: { one: 'Text one', two: 'Text two' } });
    const question = await readGoldenQuestion('quiz', 1);
    expect(question).toMatchObject({
      questionCount: 2,
      owner: 'learner@example.com',
      draft: {
        quizTitle: 'Quiz about quiz',
        questionIndex: 1,
        content: {
          question: {
            question: 'The second question about quiz?',
            diagrams: ['a', 'b', 'c', 'd'],
            correctAnswer: 0,
          },
          lessons: [
            {
              title: 'Title of one',
              content: '<p>Text one</p>',
              contentFormat: 'html',
            },
            {
              title: 'Title of two',
              content: '<p>Text two</p>',
              contentFormat: 'html',
            },
          ],
          instructions: 'Use short labels.',
        },
      },
    });
    expect(question).not.toHaveProperty('saved');
    expect(JSON.stringify(question)).not.toContain('Not shown');
  });

  it('copies nothing before a label is saved', async () => {
    addQuiz('quiz');
    const before = [...fixture.docs.keys()];
    await readGoldenQuestion('quiz', 0);
    expect([...fixture.docs.keys()]).toEqual(before);
  });

  it('reads Markdown lessons, including old ones without a format', async () => {
    addQuiz('quiz');
    fixture.docs.set('users/learner/documents/lesson-quiz', { title: 'Old' });
    fixture.files.set(
      'users/learner/documents/lesson-quiz/content.md',
      '# Old',
    );
    changeResult('quiz', { lessonHash: sha256('# Old') });
    expect(await readGoldenQuestion('quiz', 0)).toMatchObject({
      draft: {
        content: {
          lessons: [
            { title: 'Old', content: '# Old', contentFormat: 'markdown' },
          ],
        },
      },
    });
  });

  it("never follows a document's storage path, which its owner can change", async () => {
    addQuiz('theirs', { user: 'other' });
    addQuiz('quiz');
    change('users/learner/documents/lesson-quiz', {
      storagePath: lessonFile('other', 'lesson-theirs'),
    });
    const question = await readGoldenQuestion('quiz', 0);
    expect(question).toMatchObject({
      draft: { content: { lessons: [{ content: '<p>Text of quiz</p>' }] } },
    });
  });

  it.each(obstacles)('says why when %s', async (_name, obstruct, message) => {
    addQuiz('quiz');
    obstruct('quiz');
    expect(await readGoldenQuestion('quiz', 0)).toEqual({
      caseId: expect.stringMatching(/^[0-9a-f]{64}-1$/),
      problem: expect.stringMatching(message),
    });
  });

  it('knows no question outside the evaluated quiz', async () => {
    addQuiz('quiz');
    expect(await readGoldenQuestion('quiz', 2)).toBeNull();
    expect(await readGoldenQuestion('quiz', -1)).toBeNull();
    expect(await readGoldenQuestion('quiz', Number.NaN)).toBeNull();
    expect(await readGoldenQuestion('unknown', 0)).toBeNull();
  });
});

describe('saveGoldenLabel', () => {
  it('stores the question, lesson and instructions together with the label', async () => {
    addQuiz('quiz');
    await label('quiz', 0, { rightOptions: ['B'], note: ' Wrong key. ' });
    expect(await readCase('quiz')).toMatchObject({
      userId: 'learner',
      recordId: 'quiz',
      evaluationId: 'quiz',
      lessonKeys: ['lesson-quiz', sha256('Text of quiz')],
      generationModel: 'generator',
      content: {
        lessons: [{ content: '<p>Text of quiz</p>' }],
        instructions: 'Use short labels.',
      },
      label: { rightOptions: ['B'], note: 'Wrong key.' },
      checks: {
        source_grounding: 'fail',
        unique_answer: 'pass',
        instruction_adherence: 'pass',
      },
      labeledBy: 'admin',
    });
  });

  it.each(obstacles)(
    'refuses a label when %s while the page is open',
    async (_name, obstruct, message) => {
      addQuiz('quiz');
      expect(await readGoldenQuestion('quiz', 0)).toHaveProperty('draft');
      obstruct('quiz');
      const saving = label('quiz');
      await expect(saving).rejects.toBeInstanceOf(GoldenDatasetError);
      await expect(saving).rejects.toThrow(message);
      expect(await listGoldenCases()).toEqual([]);
    },
  );

  it('keeps the stored copy when a label is changed after the learner deleted the quiz', async () => {
    addQuiz('quiz');
    await label('quiz');
    const first = await readCase('quiz');
    fixture.docs.delete('users/learner/diagramQuizzes/quiz');
    fixture.files.clear();
    await label('quiz', 0, { unclearQuestion: true });
    const second = await readCase('quiz');
    expect(second.content).toEqual(first.content);
    expect(second.checks.pedagogical_quality).toBe('fail');
  });

  it('waits to be copied again after a change', async () => {
    addQuiz('quiz');
    await label('quiz');
    const { version } = await readCase('quiz');
    change(await casePath('quiz'), { syncedVersion: version });
    await label('quiz', 0, { note: 'Changed.' });
    const changed = await readCase('quiz');
    expect(changed.version).not.toBe(version);
    expect(changed.syncedVersion).toBeUndefined();
  });

  it('rejects a label without an answer', async () => {
    addQuiz('quiz');
    await expect(
      label('quiz', 0, { rightOptions: undefined }),
    ).rejects.toThrow();
  });
});

describe('the split of a label', () => {
  it('is the same for all questions about a lesson, and balanced otherwise', async () => {
    addQuiz('one', { lessons: { shared: 'Shared' } });
    addQuiz('two');
    addQuiz('three', { lessons: { shared: 'Shared' } });
    addQuiz('four');
    for (const name of ['one', 'two', 'three', 'four']) await label(name);
    await label('three', 1);
    expect(await readSplits('one', 'two', 'three', 'four')).toEqual([
      'dev',
      'test',
      'dev',
      'test',
    ]);
    expect((await readCase('three', 1)).split).toBe('dev');
  });

  it('is the same for a copy of a lesson, and for a lesson that was edited in between', async () => {
    addQuiz('original', { lessons: { original: 'Same text' } });
    await label('original');
    addQuiz('copy', { user: 'other', lessons: { copy: 'Same text' } });
    await label('copy');
    addQuiz('edited', { lessons: { original: 'New text' } });
    await label('edited');
    expect(await readSplits('original', 'copy', 'edited')).toEqual([
      'dev',
      'dev',
      'dev',
    ]);
  });

  it('stays when the question is labeled again', async () => {
    addQuiz('only');
    await label('only');
    await label('only', 0, { unclearQuestion: true });
    expect(await readSplits('only')).toEqual(['dev']);
  });

  it('becomes dev for everything that a quiz connects with a dev lesson', async () => {
    addQuiz('a', { lessons: { A: 'About A' } });
    addQuiz('b', { lessons: { B: 'About B' } });
    addQuiz('x', { lessons: { X: 'About X' } });
    addQuiz('y', { lessons: { Y: 'About Y' } });
    addQuiz('bc', { lessons: { B: 'About B', C: 'About C' } });
    addQuiz('c', { lessons: { C: 'About C' } });
    const names = ['a', 'b', 'x', 'y', 'bc', 'c'];
    for (const name of names) await label(name);
    expect(await readSplits(...names)).toEqual([
      'dev',
      'test',
      'dev',
      'test',
      'test',
      'test',
    ]);
    const readVersions = () =>
      Promise.all(names.map(async (name) => (await readCase(name)).version));
    const before = await readVersions();

    // This connects X with B, and through the quiz about B and C also with C.
    addQuiz('bx', { lessons: { B: 'About B', X: 'About X' } });
    await label('bx');
    expect(await readSplits(...names, 'bx')).toEqual([
      'dev',
      'dev',
      'dev',
      'test',
      'dev',
      'dev',
      'dev',
    ]);
    // Only what moved has to be copied to LangSmith again.
    const after = await readVersions();
    expect(names.filter((_, index) => before[index] !== after[index])).toEqual([
      'b',
      'bc',
      'c',
    ]);
  });
});

describe('labeled questions', () => {
  it('are listed with the newest label first and marked on their evaluation', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00Z') });
    addQuiz('quiz');
    await label('quiz', 1);
    vi.setSystemTime(new Date('2026-12-28T10:01:00Z'));
    await label('quiz', 0);
    vi.useRealTimers();
    expect(
      (await listGoldenCases()).map(({ questionIndex }) => questionIndex),
    ).toEqual([0, 1]);
    const data = await readArtifactEvaluation('quiz');
    expect(data && (await listLabeledQuestions(data.evaluation))).toEqual([
      0, 1,
    ]);
  });

  it('stay listed after their removal, until the trigger deletes them', async () => {
    addQuiz('quiz');
    await removeGoldenCase(await label('quiz'));
    expect(await listGoldenCases()).toMatchObject([
      { questionIndex: 0, removedAt: expect.any(String) },
    ]);
    expect(await next()).toBe('quiz2');
    fixture.docs.delete(await casePath('quiz'));
    expect(await next()).toBe('quiz1');
  });

  it('are no longer marked as removed once they are labeled again', async () => {
    addQuiz('quiz');
    await removeGoldenCase(await label('quiz'));
    await label('quiz');
    expect(await readCase('quiz')).not.toHaveProperty('removedAt');
  });

  it('can be removed again when they are already gone, as when two people do it', async () => {
    addQuiz('quiz');
    const caseId = await label('quiz');
    fixture.docs.delete(`artifactGoldenCases/${caseId}`);
    await removeGoldenCase(caseId);
    expect(await listGoldenCases()).toEqual([]);
    expect(fixture.docs.has(`artifactGoldenCases/${caseId}`)).toBe(false);
  });

  it('cannot be used to delete anything else', async () => {
    await expect(removeGoldenCase('../users/learner')).rejects.toThrow();
  });
});

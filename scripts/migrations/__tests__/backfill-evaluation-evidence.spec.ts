import { createHash } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backfillEvidence } from '../backfill-evaluation-evidence';

const { getFirestoreMock } = vi.hoisted(() => ({ getFirestoreMock: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: getFirestoreMock }));

const LINE = '─'.repeat(61);
/** Word for word what the generator gets for one rule. */
const INSTRUCTIONS = `
${LINE}
ADDITIONAL RULES TO FOLLOW:

The user has selected the following rules to guide your response.${' '}
These rules are listed in hierarchical order (parent directories first).${' '}
Please consider all rules intelligently, prioritizing based on context.

${LINE}
RULE #1 (From: /Drinks/Tea) - Style
${LINE}
Use short labels. Questions? me@example.com

${LINE}
END OF RULES

Please generate content that follows these rules while maintaining
coherence and quality.


`;
const LESSONS = '# Black Boil it.\n\n---\n\n# Green\nCool it.';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');
const hashSource = (enhancedPrompt: string, content = LESSONS) =>
  sha256(
    JSON.stringify({
      sourceContent: { title: 'Black tea + Green tea', content },
      enhancedPrompt,
    }),
  );

const records = new Map<string, object>();
const files = new Map<string, string>();
const readFile = async (path: string) => files.get(path);
/** Firestore calls this for every document that it reads. */
const onRead = vi.fn();

function document(path: string) {
  return {
    id: path.slice(path.lastIndexOf('/') + 1),
    collection: (name: string) => collection(`${path}/${name}`),
    get: async () => {
      onRead(path);
      return { data: () => records.get(path) };
    },
    update: async (fields: object) => {
      records.set(path, { ...records.get(path), ...fields });
    },
  };
}
function collection(path: string) {
  return {
    doc: (id: string) => document(`${path}/${id}`),
    get: async () => ({
      docs: [...records.keys()]
        .filter((key) => key.startsWith(`${path}/`))
        .map((key) => ({ ref: document(key), data: () => records.get(key) })),
    }),
  };
}

function addEvaluation(id: string, result: object, recordId = 'quiz') {
  records.set(`artifactEvaluations/${id}`, {
    artifactKind: 'diagramQuiz',
    userId: 'learner',
    recordId,
    generationStatus: 'completed',
    rubricVersion: 'v6',
    status: 'completed',
    createdAt: '',
    generationAt: '',
    updatedAt: '',
    attempts: 1,
    result: {
      verdict: 'pass',
      traceStatus: 'available',
      sourceStatus: 'original',
      sourceHash: hashSource(INSTRUCTIONS),
      quizHash: 'hash of the quiz',
      questionCount: 5,
      optionCount: 20,
      gateFailures: [],
      sanitizerChanged: false,
      gatesChecked: true,
      questions: [],
      quality: {},
      trajectory: {},
      inputTokens: 0,
      issues: [],
      ...result,
    },
  });
}

const run = (write = true) => backfillEvidence(getFirestore(), readFile, write);
const filledIn = () =>
  [...records].flatMap(([path, record]) =>
    'result.lessonHash' in record ? [path] : [],
  );

beforeEach(() => {
  getFirestoreMock.mockReturnValue({ collection });
  onRead.mockReset();
  records.clear();
  files.clear();
  const user = 'users/learner';
  records.set(`${user}/diagramQuizzes/quiz`, {
    documentIds: ['black', 'green'],
    appliedRuleIds: ['style', 'deleted'],
  });
  records.set(`${user}/documents/black`, {
    title: 'Black tea',
    contentFormat: 'html',
    storagePath: 'users/other/documents/secret/content.html',
  });
  records.set(`${user}/documents/green`, { title: 'Green tea' });
  files.set(
    `${user}/documents/black/content.html`,
    '<h1>Black</h1><p>Boil it.</p>',
  );
  files.set(`${user}/documents/green/content.md`, '# Green\nCool it.');
  records.set(`${user}/rules/style`, {
    name: 'Style',
    content: 'Use short labels. Questions? me@example.com',
    directoryIds: ['tea', 'coffee'],
  });
  records.set(`${user}/directories/tea`, { name: 'Tea', path: '/Drinks/Tea' });
});

describe('evaluation evidence backfill', () => {
  it('fills in what has the fingerprint of what the reviewers got', async () => {
    addEvaluation('proven', {});
    expect(await run()).toMatchObject({ proven: 1, failed: 0 });
    expect(records.get('artifactEvaluations/proven')).toMatchObject({
      'result.lessonHash': sha256(LESSONS),
      'result.instructions': INSTRUCTIONS.replace('me@example.com', '[email]'),
    });
  });

  it('fills in empty instructions for a quiz without rules', async () => {
    records.set('users/learner/diagramQuizzes/plain', {
      documentIds: ['black', 'green'],
    });
    addEvaluation('plain', { sourceHash: hashSource('') }, 'plain');
    await run();
    expect(records.get('artifactEvaluations/plain')).toMatchObject({
      'result.instructions': '',
    });
  });

  it('writes nothing in a dry run', async () => {
    addEvaluation('proven', {});
    expect(await run(false)).toMatchObject({ proven: 1 });
    expect(filledIn()).toEqual([]);
  });

  it('leaves alone what it cannot prove', async () => {
    addEvaluation('typed instructions', {
      sourceHash: hashSource(`${INSTRUCTIONS}Only five questions.`),
    });
    addEvaluation('other lesson', {
      sourceHash: hashSource(INSTRUCTIONS, 'Before the lesson was edited'),
    });
    addEvaluation('no fingerprint', { sourceHash: undefined });
    addEvaluation('deleted quiz', {}, 'deleted');
    records.set('users/learner/diagramQuizzes/path', { documentIds: ['a/b'] });
    addEvaluation('path instead of an ID', {}, 'path');
    records.set('users/learner/diagramQuizzes/orphan', { documentId: 'gone' });
    addEvaluation('deleted lesson', {}, 'orphan');
    expect(await run()).toMatchObject({ proven: 0, unproven: 6, failed: 0 });
    expect(filledIn()).toEqual([]);
  });

  it('skips evaluations that need nothing', async () => {
    addEvaluation('complete', { lessonHash: 'known' });
    addEvaluation('failed generation', { quizHash: undefined });
    addEvaluation('current lesson', { sourceStatus: 'current' });
    records.set('artifactEvaluations/pending', { userId: 'learner' });
    expect(await run()).toMatchObject({ untouched: 4, unproven: 0 });
    expect(onRead).not.toHaveBeenCalled();
  });

  it('goes on after a failure, and logs nothing that leads to a user', async () => {
    const log = vi.spyOn(console, 'error').mockReturnValue();
    records.set('users/learner/diagramQuizzes/unlucky', {});
    addEvaluation('unlucky', {}, 'unlucky');
    addEvaluation('proven', {});
    onRead.mockImplementation((path: string) => {
      if (path.endsWith('/unlucky'))
        throw Object.assign(new Error(`Cannot read ${path}`), { code: 14 });
    });
    expect(await run()).toMatchObject({ proven: 1, failed: 1 });
    expect(log.mock.calls).toEqual([
      ['An evaluation failed (error code: 14).'],
    ]);
    log.mockRestore();
  });
});

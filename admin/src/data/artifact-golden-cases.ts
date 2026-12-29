import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ARTIFACT_GOLDEN_CASES_COLLECTION,
  artifactGoldenCaseSchema,
  artifactGoldenContentSchema,
  artifactGoldenLabelSchema,
  deriveGoldenChecks,
  joinLessonTexts,
  type IArtifactGoldenCase,
  type IArtifactGoldenContent,
} from '@shared-types/artifact-golden-cases';
import {
  artifactEvaluationQuizSchema,
  type IArtifactEvaluation,
  type IArtifactEvaluationQuiz,
} from '@shared-types/artifact-evaluations';
import { resolveDocumentContentFormat } from '@shared-types';
import { requireAdminSession } from '../auth/session';
import { getAdminBucket, getAdminFirestore } from '../firebase/admin';
import {
  hashEvaluatedQuiz,
  listArtifactEvaluations,
  readArtifactEvaluation,
  type IAdminArtifactEvaluation,
} from './artifact-evaluations';
import { getUserById } from './users';

/**
 * A trigger only gets events of up to 512 KB, and the event of a change holds the document before
 * and after it.
 */
const MAX_CONTENT_BYTES = 200_000;
const LESSON_MISSING =
  'The learner deleted the lesson of this quiz, so there is nothing to check the question against.';

/** A problem to show to the labeler. */
export class GoldenDatasetError extends Error {}

const documentIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,100}$/);
const documentSchema = z.object({
  title: z.string(),
  contentFormat: z.enum(['html', 'markdown']).nullish(),
});
/** Leaves out the lesson, which can be long. */
const caseSummarySchema = artifactGoldenCaseSchema
  .pick({
    evaluationId: true,
    quizTitle: true,
    questionIndex: true,
    split: true,
    checks: true,
    labeledAt: true,
    version: true,
    syncedVersion: true,
    removedAt: true,
  })
  .extend({
    content: z.object({ question: z.object({ question: z.string() }) }),
  });

export interface IGoldenCaseSummary extends z.infer<typeof caseSummarySchema> {
  id: string;
}

export interface IGoldenQuestionRef {
  caseId: string;
  evaluationId: string;
  questionIndex: number;
}

/** A question with everything that its label will be stored with. */
type GoldenCaseDraft = Pick<
  IArtifactGoldenCase,
  | 'artifactKind'
  | 'userId'
  | 'recordId'
  | 'lessonKeys'
  | 'evaluationId'
  | 'quizTitle'
  | 'questionIndex'
  | 'generationModel'
  | 'content'
>;

export interface IGoldenQuestion {
  caseId: string;
  questionCount: number;
  /** The email address of the learner. */
  owner: string;
  draft: GoldenCaseDraft;
  saved?: IArtifactGoldenCase;
}

/** A question that cannot be labeled. */
export interface IUnavailableQuestion {
  caseId: string;
  problem: string;
}

interface ILabelableQuiz {
  quiz: IArtifactEvaluationQuiz;
  lessonKeys: string[];
  /** By question. Unset for a question without four options and a stored key. */
  contents: (IArtifactGoldenContent | undefined)[];
}

function goldenCases() {
  return getAdminFirestore().collection(ARTIFACT_GOLDEN_CASES_COLLECTION);
}

function userCollection(userId: string, name: string) {
  return getAdminFirestore().collection('users').doc(userId).collection(name);
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The same for all evaluations of one version of a learner's quiz. */
function goldenCaseId(
  { userId, recordId, result }: IArtifactEvaluation,
  questionIndex: number,
): string {
  const quizVersion = JSON.stringify([userId, recordId, result?.quizHash]);
  return `${sha256(quizVersion)}-${questionIndex + 1}`;
}

function getDocumentIds(quiz: IArtifactEvaluationQuiz): string[] {
  if (quiz.documentIds?.length) return quiz.documentIds;
  return quiz.documentId ? [quiz.documentId] : [];
}

/**
 * Trusts nothing that a learner can edit. The IDs in a quiz could be paths, and the storage path in
 * a document could lead to another learner's file.
 */
async function readLesson(
  userId: string,
  documentId: string,
): Promise<IArtifactGoldenContent['lessons'][number]> {
  if (!documentIdSchema.safeParse(documentId).success)
    throw new GoldenDatasetError(LESSON_MISSING);
  const snapshot = await userCollection(userId, 'documents')
    .doc(documentId)
    .get();
  const document = documentSchema.safeParse(snapshot.data()).data;
  if (!document) throw new GoldenDatasetError(LESSON_MISSING);
  const contentFormat = resolveDocumentContentFormat(
    document.contentFormat ?? undefined,
  );
  const fileName = contentFormat === 'html' ? 'content.html' : 'content.md';
  try {
    const [file] = await getAdminBucket()
      .file(`users/${userId}/documents/${documentId}/${fileName}`)
      .download();
    return {
      title: document.title,
      content: file.toString('utf8'),
      contentFormat,
    };
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 404
    )
      throw new GoldenDatasetError(LESSON_MISSING);
    throw error;
  }
}

/**
 * Reads an evaluated quiz with its lesson. Throws a GoldenDatasetError unless they are still what
 * the automatic reviewers got, as a label could otherwise not be compared with their verdicts.
 */
async function readLabelableQuiz({
  userId,
  recordId,
  result,
}: IArtifactEvaluation): Promise<ILabelableQuiz> {
  const snapshot = await userCollection(userId, 'diagramQuizzes')
    .doc(recordId)
    .get();
  const quiz = artifactEvaluationQuizSchema.safeParse(snapshot.data()).data;
  if (!quiz) throw new GoldenDatasetError('The learner deleted this quiz.');
  if (hashEvaluatedQuiz(quiz) !== result?.quizHash)
    throw new GoldenDatasetError(
      'The learner changed this quiz after it was evaluated. Evaluate it again to label the new version.',
    );
  // Comes first, because another evaluation does not help without the lesson.
  const documentIds = getDocumentIds(quiz);
  const lessons = await Promise.all(
    documentIds.map((id) => readLesson(userId, id)),
  );
  const { lessonHash, instructions } = result;
  if (!lessonHash)
    throw new GoldenDatasetError(
      'This evaluation does not say which version of the lesson it used. Evaluate the quiz again to label its questions.',
    );
  if (sha256(joinLessonTexts(lessons)) !== lessonHash)
    throw new GoldenDatasetError(
      'The lesson is no longer the version that the automatic reviewers got, so your answers could not be compared with theirs.',
    );
  if (
    instructions === undefined ||
    Buffer.byteLength(JSON.stringify([quiz.questions, lessons, instructions])) >
      MAX_CONTENT_BYTES
  )
    throw new GoldenDatasetError(
      'The lesson and the instructions are too long to be stored with a label.',
    );
  return {
    quiz,
    lessonKeys: [
      ...documentIds,
      ...lessons.map((lesson) => sha256(joinLessonTexts([lesson]))),
    ],
    contents: quiz.questions.map(
      (question) =>
        artifactGoldenContentSchema.safeParse({
          question,
          lessons,
          instructions,
        }).data,
    ),
  };
}

async function listLabelableQuestions(
  evaluation: IArtifactEvaluation,
): Promise<number[]> {
  try {
    const { contents } = await readLabelableQuiz(evaluation);
    return contents.flatMap((content, index) => (content ? [index] : []));
  } catch (error) {
    if (error instanceof GoldenDatasetError) return [];
    throw error;
  }
}

/**
 * The latest evaluation of each version of a quiz. Quizzes with a reported problem come first, then
 * newer ones.
 */
async function listEvaluatedQuizzes(): Promise<IAdminArtifactEvaluation[]> {
  const latest = new Map<string, IAdminArtifactEvaluation>();
  for (const evaluation of await listArtifactEvaluations()) {
    if (!evaluation.result?.quizHash) continue;
    const id = goldenCaseId(evaluation, 0);
    const other = latest.get(id);
    if (!other || other.createdAt < evaluation.createdAt)
      latest.set(id, evaluation);
  }
  const quizzes = [...latest.values()];
  const hasProblem = ({ result }: IAdminArtifactEvaluation) =>
    result?.verdict !== 'pass';
  return [
    ...quizzes.filter(hasProblem),
    ...quizzes.filter((quiz) => !hasProblem(quiz)),
  ];
}

/**
 * The questions that can be labeled and have no label yet. Starts after the given question, so that
 * skipped ones come last. The questions of a quiz stay together, so that the labeler has to read
 * its lesson only once.
 */
export async function listUnlabeledQuestions(
  after?: string,
): Promise<IGoldenQuestionRef[]> {
  const [quizzes, cases] = await Promise.all([
    listEvaluatedQuizzes(),
    listGoldenCases(),
  ]);
  const labeled = new Set(cases.map(({ id }) => id));
  const byQuiz = await Promise.all(
    quizzes.map(async (evaluation) => {
      const caseIds = Array.from(
        { length: evaluation.result?.questionCount ?? 0 },
        (_, index) => goldenCaseId(evaluation, index),
      );
      const isDone = caseIds.every((id) => labeled.has(id));
      const labelable = isDone ? [] : await listLabelableQuestions(evaluation);
      return caseIds.map((caseId, questionIndex) => ({
        caseId,
        evaluationId: evaluation.id,
        questionIndex,
        isOpen: !labeled.has(caseId) && labelable.includes(questionIndex),
      }));
    }),
  );
  const questions = byQuiz.flat();
  const start = questions.findIndex(({ caseId }) => caseId === after) + 1;
  return [...questions.slice(start), ...questions.slice(0, start)].filter(
    ({ isOpen }) => isOpen,
  );
}

export async function listGoldenCases(): Promise<IGoldenCaseSummary[]> {
  await requireAdminSession();
  const snapshot = await goldenCases()
    .orderBy('labeledAt', 'desc')
    .select(
      'evaluationId',
      'quizTitle',
      'questionIndex',
      'split',
      'checks',
      'labeledAt',
      'version',
      'syncedVersion',
      'removedAt',
      'content.question.question',
    )
    .get();
  return snapshot.docs.flatMap((doc) => {
    const summary = caseSummarySchema.safeParse(doc.data());
    return summary.success ? [{ ...summary.data, id: doc.id }] : [];
  });
}

/** The first other unlabeled question after the given one. Goes back to the start at the end. */
export async function findNextGoldenQuestion(
  after?: string,
): Promise<IGoldenQuestionRef | undefined> {
  const questions = await listUnlabeledQuestions(after);
  return questions.find(({ caseId }) => caseId !== after);
}

/** Which questions of an evaluated quiz have a label. */
export async function listLabeledQuestions(
  evaluation: IArtifactEvaluation,
): Promise<number[]> {
  await requireAdminSession();
  const { result } = evaluation;
  if (!result?.quizHash || !result.questionCount) return [];
  const snapshots = await getAdminFirestore().getAll(
    ...Array.from({ length: result.questionCount }, (_, index) =>
      goldenCases().doc(goldenCaseId(evaluation, index)),
    ),
    { fieldMask: ['labeledAt'] },
  );
  return snapshots.flatMap(({ exists }, index) => (exists ? [index] : []));
}

async function buildDraft(
  evaluation: IAdminArtifactEvaluation,
  questionIndex: number,
): Promise<GoldenCaseDraft> {
  const { quiz, lessonKeys, contents } = await readLabelableQuiz(evaluation);
  const content = contents[questionIndex];
  if (!content)
    throw new GoldenDatasetError(
      'This question does not have four options and a stored key.',
    );
  return {
    artifactKind: 'diagramQuiz',
    userId: evaluation.userId,
    recordId: evaluation.recordId,
    lessonKeys,
    evaluationId: evaluation.id,
    quizTitle: quiz.title,
    questionIndex,
    ...(quiz.generationModel ? { generationModel: quiz.generationModel } : {}),
    content,
  };
}

/** Uses the stored copy if the question has a label, and the learner's library otherwise. */
export async function readGoldenQuestion(
  evaluationId: string,
  questionIndex: number,
): Promise<IGoldenQuestion | IUnavailableQuestion | null> {
  await requireAdminSession();
  const evaluation = (await readArtifactEvaluation(evaluationId))?.evaluation;
  const { quizHash, questionCount = 0 } = evaluation?.result ?? {};
  const isKnown =
    Number.isInteger(questionIndex) &&
    questionIndex >= 0 &&
    questionIndex < questionCount;
  if (!evaluation || !quizHash || !isKnown) return null;
  const caseId = goldenCaseId(evaluation, questionIndex);
  const [snapshot, owner] = await Promise.all([
    goldenCases().doc(caseId).get(),
    getUserById(evaluation.userId),
  ]);
  const saved = artifactGoldenCaseSchema.safeParse(snapshot.data()).data;
  try {
    return {
      caseId,
      questionCount,
      owner: owner?.email ?? evaluation.userId,
      draft: saved ?? (await buildDraft(evaluation, questionIndex)),
      ...(saved ? { saved } : {}),
    };
  } catch (error) {
    if (error instanceof GoldenDatasetError)
      return { caseId, problem: error.message };
    throw error;
  }
}

const splitCaseSchema = artifactGoldenCaseSchema.pick({
  split: true,
  lessonKeys: true,
});
interface ISplitCase extends z.infer<typeof splitCaseSchema> {
  id: string;
}

/** The cases that have one of the lessons, or are connected to them through other cases. */
function findLinkedCases(
  cases: ISplitCase[],
  lessonKeys: string[],
): ISplitCase[] {
  const linkedKeys = new Set(lessonKeys);
  let linked: ISplitCase[] = [];
  let previousCount: number;
  do {
    previousCount = linked.length;
    linked = cases.filter((entry) =>
      entry.lessonKeys.some((key) => linkedKeys.has(key)),
    );
    for (const entry of linked)
      entry.lessonKeys.forEach((key) => linkedKeys.add(key));
  } while (linked.length > previousCount);
  return linked;
}

/**
 * Linked cases share a split. If a quiz connects both splits, all of them belong in "dev", because
 * its cases may have been used for tuning already. A new lesson goes to the smaller split.
 */
function chooseSplit(
  cases: ISplitCase[],
  linked: ISplitCase[],
): IArtifactGoldenCase['split'] {
  if (linked.some(({ split }) => split === 'dev')) return 'dev';
  if (linked.length) return 'test';
  const inDev = cases.filter(({ split }) => split === 'dev').length;
  return inDev <= cases.length / 2 ? 'dev' : 'test';
}

/** Stores the label with a copy of what the labeler saw. A trigger then copies it to LangSmith. */
export async function saveGoldenLabel(
  evaluationId: string,
  questionIndex: number,
  input: unknown,
): Promise<string> {
  const actor = await requireAdminSession();
  const label = artifactGoldenLabelSchema.parse(input);
  const question = await readGoldenQuestion(evaluationId, questionIndex);
  if (!question)
    throw new GoldenDatasetError('This question is no longer available.');
  if ('problem' in question) throw new GoldenDatasetError(question.problem);
  const { caseId, draft } = question;
  await getAdminFirestore().runTransaction(async (transaction) => {
    const { docs } = await transaction.get(
      goldenCases().select('split', 'lessonKeys'),
    );
    const cases = docs.flatMap((doc) => {
      const parsed = splitCaseSchema.safeParse(doc.data());
      return parsed.success ? [{ ...parsed.data, id: doc.id }] : [];
    });
    const linked = findLinkedCases(cases, draft.lessonKeys);
    const split = chooseSplit(cases, linked);
    for (const other of linked)
      if (other.id !== caseId && other.split !== split)
        transaction.update(goldenCases().doc(other.id), {
          split,
          version: randomUUID(),
        });
    const goldenCase: IArtifactGoldenCase = {
      artifactKind: draft.artifactKind,
      userId: draft.userId,
      recordId: draft.recordId,
      lessonKeys: draft.lessonKeys,
      evaluationId: draft.evaluationId,
      quizTitle: draft.quizTitle,
      questionIndex: draft.questionIndex,
      ...(draft.generationModel
        ? { generationModel: draft.generationModel }
        : {}),
      content: draft.content,
      split,
      label,
      checks: deriveGoldenChecks(label, draft.content),
      labeledBy: actor.uid,
      labeledAt: new Date().toISOString(),
      version: randomUUID(),
    };
    transaction.set(goldenCases().doc(caseId), goldenCase);
  });
  return caseId;
}

/**
 * Marks a label as removed. A trigger then removes the question from LangSmith, and the case only
 * after that. So if LangSmith is down for long, the case still shows what is left to do.
 */
export async function removeGoldenCase(caseId: string): Promise<void> {
  await requireAdminSession();
  const id = z
    .string()
    .regex(/^[0-9a-f]{64}-\d+$/)
    .parse(caseId);
  const ref = goldenCases().doc(id);
  if ((await ref.get()).exists)
    await ref.update({ removedAt: new Date().toISOString() });
}

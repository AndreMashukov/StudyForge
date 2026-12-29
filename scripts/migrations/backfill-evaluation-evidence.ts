#!/usr/bin/env node
/**
 * Fill in `result.lessonHash` and `result.instructions` of diagram quiz evaluations stored before
 * these fields existed. The golden dataset in the admin app needs them, so that a person judges a
 * question by the same lesson and instructions as the automatic reviewers. Without them, nothing
 * can be labeled until its quiz is evaluated again.
 *
 * Rebuilds both from today's data, and stores them only if they match the fingerprint of what the
 * reviewers got (`result.sourceHash`). Leaves all other evaluations alone. Safe to re-run.
 * Prints only counts, because release logs are public.
 *
 * @release-phase post-functions
 * @release-required
 *
 * Usage:
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/backfill-evaluation-evidence.ts
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/backfill-evaluation-evidence.ts --write
 */
import { createHash } from 'node:crypto';
import {
  applicationDefault,
  deleteApp,
  initializeApp,
} from 'firebase-admin/app';
import {
  getFirestore,
  type DocumentReference,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { z } from 'zod';
import { artifactEvaluationSchema } from '../../libs/shared-types/src/artifact-evaluations';
import { joinLessonTexts } from '../../libs/shared-types/src/artifact-golden-cases';

const idSchema = z.string().regex(/^[A-Za-z0-9-]+$/);
const quizSchema = z.object({
  documentId: idSchema.optional(),
  documentIds: z.array(idSchema).optional(),
  appliedRuleIds: z.array(idSchema).optional(),
});
const documentSchema = z.object({
  title: z.string(),
  contentFormat: z.enum(['html', 'markdown']).nullish(),
});
const ruleSchema = z.object({
  name: z.string(),
  content: z.string(),
  directoryIds: z.array(idSchema),
});
const directorySchema = z.object({
  name: z.string(),
  path: z.string().optional(),
});

const CONCURRENCY = 8;

/** Gives undefined if there is no such file. */
type ReadFile = (path: string) => Promise<string | undefined>;

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** As `redactEvaluationText` does before the reviewers get a text. */
function redact(text: string): string {
  return text
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, '[email]')
    .replace(
      /\b(?:sk-or-v1-|sk-proj-|lsv2_pt_|AIza)[A-Za-z0-9_-]{16,}\b/g,
      '[credential]',
    );
}

/** As `formatRulesForPrompt` did for the generator. */
async function formatRules(
  user: DocumentReference,
  ruleIds: string[],
): Promise<string> {
  const line = '─'.repeat(61);
  const blocks: string[] = [];
  for (const id of ruleIds) {
    const snapshot = await user.collection('rules').doc(id).get();
    const rule = ruleSchema.safeParse(snapshot.data()).data;
    if (!rule) continue;
    const [directoryId] = rule.directoryIds;
    const directory = directoryId
      ? await user.collection('directories').doc(directoryId).get()
      : undefined;
    const { path, name } =
      directorySchema.safeParse(directory?.data()).data ?? {};
    blocks.push(
      [
        line,
        `RULE #${blocks.length + 1} (From: ${path || name || 'Unknown Directory'}) - ${rule.name}`,
        line,
        rule.content,
      ].join('\n'),
    );
  }
  if (!blocks.length) return '';
  return [
    '',
    line,
    'ADDITIONAL RULES TO FOLLOW:',
    '',
    'The user has selected the following rules to guide your response. ',
    'These rules are listed in hierarchical order (parent directories first). ',
    'Please consider all rules intelligently, prioritizing based on context.',
    '',
    blocks.join('\n\n'),
    '',
    line,
    'END OF RULES',
    '',
    'Please generate content that follows these rules while maintaining',
    'coherence and quality.',
    '',
  ].join('\n');
}

async function rebuildEvidence(
  user: DocumentReference,
  recordId: string,
  readFile: ReadFile,
) {
  const snapshot = await user.collection('diagramQuizzes').doc(recordId).get();
  const quiz = quizSchema.safeParse(snapshot.data()).data;
  if (!quiz) return undefined;
  const { documentId, documentIds, appliedRuleIds = [] } = quiz;
  const lessons: {
    title: string;
    content: string;
    contentFormat: 'html' | 'markdown';
  }[] = [];
  const singleId = documentId ? [documentId] : [];
  for (const id of documentIds?.length ? documentIds : singleId) {
    const record = await user.collection('documents').doc(id).get();
    const document = documentSchema.safeParse(record.data()).data;
    if (!document) return undefined;
    const { title } = document;
    const contentFormat = document.contentFormat ?? 'markdown';
    const extension = contentFormat === 'html' ? 'html' : 'md';
    const content = await readFile(
      `users/${user.id}/documents/${id}/content.${extension}`,
    );
    if (content === undefined) return undefined;
    lessons.push({ title, content, contentFormat });
  }
  const title = lessons.map((lesson) => lesson.title).join(' + ');
  const content = joinLessonTexts(lessons);
  const rules = await formatRules(user, appliedRuleIds);
  // Instructions that the learner typed would follow here. If there were any, the hash is another.
  const enhancedPrompt = rules && `${rules}\n\n`;
  return {
    sourceHash: sha256(
      JSON.stringify({ sourceContent: { title, content }, enhancedPrompt }),
    ),
    lessonHash: sha256(content),
    instructions: redact(enhancedPrompt),
  };
}

export async function backfillEvidence(
  db: Firestore,
  readFile: ReadFile,
  write: boolean,
) {
  const counts = { proven: 0, unproven: 0, untouched: 0, failed: 0 };
  const processEvaluation = async (doc: QueryDocumentSnapshot) => {
    const evaluation = artifactEvaluationSchema.safeParse(doc.data()).data;
    const { quizHash, sourceStatus, sourceHash, lessonHash } =
      evaluation?.result ?? {};
    // Without a quiz, there is nothing to label.
    const isIncomplete = quizHash && !lessonHash;
    if (!evaluation || !isIncomplete || sourceStatus !== 'original') {
      counts.untouched += 1;
      return;
    }
    try {
      const evidence = await rebuildEvidence(
        db.collection('users').doc(evaluation.userId),
        evaluation.recordId,
        readFile,
      );
      if (!evidence || evidence.sourceHash !== sourceHash) {
        counts.unproven += 1;
        return;
      }
      if (write)
        await doc.ref.update({
          'result.lessonHash': evidence.lessonHash,
          'result.instructions': evidence.instructions,
        });
      counts.proven += 1;
    } catch (error) {
      counts.failed += 1;
      // The message can have a user ID in it.
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String(error.code)
          : 'none';
      console.error(`An evaluation failed (error code: ${code}).`);
    }
  };
  const { docs } = await db.collection('artifactEvaluations').get();
  for (let start = 0; start < docs.length; start += CONCURRENCY)
    await Promise.all(
      docs.slice(start, start + CONCURRENCY).map(processEvaluation),
    );
  return counts;
}

async function main(): Promise<void> {
  const write = process.argv.includes('--write');
  const projectId = process.env.GCLOUD_PROJECT;
  if (!projectId) {
    throw new Error('Set GCLOUD_PROJECT to the target Google Cloud project.');
  }
  const app = initializeApp({ projectId, credential: applicationDefault() });
  const bucket = getStorage(app).bucket(
    process.env.STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
  );
  const readFile: ReadFile = async (path) => {
    try {
      const [file] = await bucket.file(path).download();
      return file.toString('utf8');
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 404
      )
        return undefined;
      throw error;
    }
  };
  try {
    const { proven, unproven, untouched, failed } = await backfillEvidence(
      getFirestore(app),
      readFile,
      write,
    );
    console.log(
      `${write ? 'Filled in' : 'Would fill in'}: ${proven}, ` +
        `cannot be proven: ${unproven}, nothing to do: ${untouched}, failed: ${failed}.`,
    );
    if (failed) {
      throw new Error(`${failed} evaluations failed; re-run to retry them.`);
    }
  } finally {
    await deleteApp(app);
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Backfill failed.');
    process.exitCode = 1;
  });
}

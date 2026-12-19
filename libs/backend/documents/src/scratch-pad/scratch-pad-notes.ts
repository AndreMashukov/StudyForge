import { z } from 'zod';
import {
  scratchPadAttemptSchema,
  type IScratchPadAttempt,
  type IVoiceStudyNoteSummary,
} from '@shared-types';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { htmlText, isScratchPadNote } from '../voice-study-notes';

/** Leaves room under Firestore's 1 MiB document limit. */
const maxContentBytes = 800_000;

const contentSchema = z.object({ attempts: z.array(scratchPadAttemptSchema) });

function buildNoteHtml(attempts: IScratchPadAttempt[]) {
  // Group by question: a retried save can land after the question was replaced.
  const questions = [...new Set(attempts.map(({ question }) => question))];
  const paragraphs = questions.flatMap((question) => [
    `<p><strong>Question</strong><br>${htmlText(question)}</p>`,
    ...attempts
      .filter((attempt) => attempt.question === question)
      .flatMap(({ answer, score, hint }) => [
        `<p><strong>Your answer</strong><br>${htmlText(answer)}</p>`,
        `<p><strong>Score</strong><br>${score}/10</p>`,
        ...(hint ? [`<p><strong>Hint</strong><br>${htmlText(hint)}</p>`] : []),
      ]),
  ]);
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Scratch pad answers</title></head><body>${paragraphs.join('\n')}</body></html>`;
}

function buildNoteContent(attempts: IScratchPadAttempt[]) {
  let kept = attempts;
  for (;;) {
    const content = { attempts: kept, html: buildNoteHtml(kept) };
    if (
      kept.length <= 1 ||
      Buffer.byteLength(JSON.stringify(content)) <= maxContentBytes
    ) {
      return content;
    }
    kept = kept.slice(1);
  }
}

/**
 * Adds a scored answer to the scratch pad's single note, creating it if needed.
 * Saving the same attempt again changes nothing. Returns the note id, or null when
 * the document no longer exists.
 */
export async function saveScratchPadAttempt(params: {
  userId: string;
  documentId: string;
  sectionIndex: number;
  heading: string;
  attempt: IScratchPadAttempt;
}): Promise<string | null> {
  const { userId, documentId, sectionIndex, heading } = params;
  // Never store an attempt that the next save could not read back.
  const attempt = scratchPadAttemptSchema.parse(params.attempt);
  const note = FirestorePaths.notes(userId).doc(
    `scratch-pad-${documentId}-${sectionIndex}`,
  );
  const contentRef = note.collection('noteContent').doc('html');

  return note.firestore.runTransaction(async (transaction) => {
    const [source, content] = await Promise.all([
      transaction.get(FirestorePaths.document(userId, documentId)),
      transaction.get(contentRef),
    ]);
    if (!source.exists || source.get('status') === 'deleted') return null;

    const previous = content.exists
      ? contentSchema.parse(content.data()).attempts
      : [];
    if (previous.some(({ id }) => id === attempt.id)) return note.id;

    const title: unknown = source.get('title');
    const directoryId: unknown = source.get('directoryId');
    const metadata: Omit<IVoiceStudyNoteSummary, 'id'> = {
      kind: 'scratchPad',
      heading,
      documentId,
      documentTitle: typeof title === 'string' ? title : 'Document',
      directoryId:
        typeof directoryId === 'string' && directoryId ? directoryId : null,
      endedAt: new Date().toISOString(),
    };
    transaction.set(note, metadata);
    transaction.set(contentRef, buildNoteContent([...previous, attempt]));
    return note.id;
  });
}

/** Scratch pad notes live in their document's folder, so they move with it. */
export async function moveScratchPadNotes(userId: string, documentId: string) {
  const query = FirestorePaths.notes(userId).where(
    'documentId',
    '==',
    documentId,
  );
  await query.firestore.runTransaction(async (transaction) => {
    // Read the current folder: trigger events can arrive late or out of order.
    const source = await transaction.get(
      FirestorePaths.document(userId, documentId),
    );
    if (!source.exists) return;
    const directoryId: unknown = source.get('directoryId') ?? null;
    const notes = await transaction.get(query);
    for (const note of notes.docs) {
      if (isScratchPadNote(note) && note.get('directoryId') !== directoryId) {
        transaction.update(note.ref, { directoryId });
      }
    }
  });
}

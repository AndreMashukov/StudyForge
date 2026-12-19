import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { Timestamp, type DocumentSnapshot } from 'firebase-admin/firestore';
import { z } from 'zod';
import type { IVoiceStudyNoteSummary } from '@shared-types';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';

export const VOICE_STUDY_WEBHOOK_HEADER = 'x-studyforge-voice-token';

const sessionLifetimeMs = 30 * 60 * 1000;
const sessionCredentialSchema = z
  .string()
  .regex(/^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/);
const sessionSchema = z.object({
  userId: z.string().min(1),
  documentId: z.string().min(1),
  directoryId: z.string().min(1).nullable(),
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.instanceof(Timestamp),
  callId: z.uuid().optional(),
  processed: z.boolean().optional(),
});

const reportSchema = z.object({
  message: z.object({
    type: z.literal('end-of-call-report'),
    call: z.object({ id: z.uuid() }),
    endedAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
    artifact: z
      .object({
        messages: z.array(z.unknown()).optional().catch(undefined),
        transcript: z.string().optional().catch(undefined),
      })
      .nullish(),
  }),
});

const spokenTurnSchema = z.object({
  role: z.enum(['user', 'bot', 'assistant']),
  message: z.string().trim().min(1),
});

function hashToken(token: string) {
  return createHash('sha256').update(token).digest();
}

export async function createVoiceStudySession(
  userId: string,
  documentId: string,
  directoryId: string | null,
) {
  const sessionId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const ref = FirestorePaths.voiceStudySession(sessionId);
  await ref.create({
    userId,
    documentId,
    directoryId,
    tokenHash: hashToken(token).toString('hex'),
    expiresAt: Timestamp.fromMillis(Date.now() + sessionLifetimeMs),
  });
  return {
    credential: `${sessionId}.${token}`,
    bindCall: (callId: string) => ref.update({ callId }),
  };
}

export function htmlText(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r\n?|\n/g, '<br>');
}

function buildTranscriptHtml(
  artifact: z.infer<typeof reportSchema>['message']['artifact'],
) {
  const paragraphs: string[] = [];
  for (const candidate of artifact?.messages ?? []) {
    const turn = spokenTurnSchema.safeParse(candidate);
    if (!turn.success) continue;
    const { role, message } = turn.data;
    const speaker = role === 'user' ? 'You' : 'Voice Study';
    paragraphs.push(
      `<p><strong>${speaker}</strong><br>${htmlText(message)}</p>`,
    );
  }

  const transcript = artifact?.transcript?.trim();
  const body = paragraphs.length
    ? paragraphs.join('\n')
    : transcript && `<p>${htmlText(transcript)}</p>`;
  return body
    ? `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Voice Study transcript</title></head><body>${body}</body></html>`
    : null;
}

export async function saveVoiceStudyReport(
  credential: string | undefined,
  body: unknown,
) {
  if (!sessionCredentialSchema.safeParse(credential).success || !credential) {
    return { status: 401, outcome: 'invalid-credential' };
  }
  const [sessionId, token] = credential.split('.');
  const ref = FirestorePaths.voiceStudySession(sessionId);

  return ref.firestore.runTransaction(async (transaction) => {
    const session = sessionSchema.safeParse(
      (await transaction.get(ref)).data(),
    );
    if (
      !session.success ||
      session.data.expiresAt.toMillis() <= Date.now() ||
      !timingSafeEqual(
        hashToken(token),
        Buffer.from(session.data.tokenHash, 'hex'),
      )
    ) {
      return { status: 401, outcome: 'invalid-credential' };
    }

    const report = reportSchema.safeParse(body);
    if (!report.success) return { status: 400, outcome: 'invalid-report' };
    const { artifact, call, endedAt } = report.data.message;
    const { callId, directoryId, documentId, processed, userId } = session.data;

    if (!callId) return { status: 503, outcome: 'awaiting-call-registration' };
    if (callId !== call.id) return { status: 403, outcome: 'call-mismatch' };
    if (processed) return { status: 204, outcome: 'already-processed' };

    const html = buildTranscriptHtml(artifact);
    if (!html) {
      transaction.update(ref, { processed: true });
      return { status: 204, outcome: 'empty' };
    }

    const [source, directory] = await Promise.all([
      transaction.get(FirestorePaths.document(userId, documentId)),
      directoryId
        ? transaction.get(FirestorePaths.directory(userId, directoryId))
        : null,
    ]);
    if (
      !source.exists ||
      source.get('status') === 'deleted' ||
      (directory && !directory.exists)
    ) {
      transaction.update(ref, { processed: true });
      return { status: 204, outcome: 'source-unavailable' };
    }

    const note = FirestorePaths.notes(userId).doc(callId);
    const sourceTitle: unknown = source.get('title');
    const metadata: Omit<IVoiceStudyNoteSummary, 'id'> = {
      directoryId,
      documentId,
      documentTitle: typeof sourceTitle === 'string' ? sourceTitle : 'Document',
      endedAt: endedAt
        ? new Date(endedAt).toISOString()
        : new Date().toISOString(),
    };
    transaction.create(note, metadata);
    transaction.create(note.collection('noteContent').doc('html'), { html });
    transaction.update(ref, { processed: true });
    return { status: 204, outcome: 'saved' };
  });
}

export function isScratchPadNote(note: DocumentSnapshot) {
  return note.get('kind') === 'scratchPad';
}

/**
 * Deletes the notes of a removed document or folder. Scratch pad notes belong to
 * their document, so removing a folder leaves them to the document's own cleanup.
 */
export async function deleteVoiceStudyNotes(
  userId: string,
  field: 'documentId' | 'directoryId',
  id: string,
) {
  const pageSize = 250;
  const query = FirestorePaths.notes(userId)
    .where(field, '==', id)
    .limit(pageSize);
  let pageQuery = query;
  for (;;) {
    const page = await pageQuery.get();
    if (page.empty) return;
    const batch = query.firestore.batch();
    for (const note of page.docs) {
      if (field === 'directoryId' && isScratchPadNote(note)) continue;
      const { ref } = note;
      batch.delete(ref.collection('noteContent').doc('html'));
      batch.delete(ref);
    }
    await batch.commit();
    if (page.size < pageSize) return;
    pageQuery = query.startAfter(page.docs[page.docs.length - 1]);
  }
}

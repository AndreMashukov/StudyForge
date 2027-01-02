import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createVoiceStudySession,
  deleteVoiceStudyNotes,
  saveVoiceStudyReport,
} from '../libs/backend/documents/src/voice-study-notes';
import {
  moveScratchPadNotes,
  saveScratchPadAttempt,
} from '../libs/backend/documents/src/scratch-pad/scratch-pad-notes';

const PROJECT_ID = 'demo-study-forge-rules-test';
const OWNER_UID = 'owner-user';
const OTHER_UID = 'other-user';

const RULES_PATH = resolve(__dirname, '../firestore.rules');

let testEnv: RulesTestEnvironment;

async function seedDocument(
  userId: string,
  documentId: string,
  data: Record<string, unknown> = { title: 'Seed document' },
): Promise<void> {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), `users/${userId}/documents/${documentId}`),
      data,
    );
  });
}

describe('firestore.rules client write hardening', () => {
  const app = initializeApp({ projectId: PROJECT_ID });
  const adminDb = getFirestore(app);

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(RULES_PATH, 'utf8'),
      },
    });
  });

  afterAll(async () => {
    await deleteApp(app);
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  describe('Voice Study notes', () => {
    const callId = 'e6c07391-ffd9-44d1-ba57-7385cec0904f';
    const root = `users/${OWNER_UID}`;
    const notePath = `${root}/notes/${callId}`;
    const contentPath = `${notePath}/noteContent/html`;
    const endedAt = '2026-12-01T05:00:00.000Z';
    const report = {
      message: {
        type: 'end-of-call-report', endedAt, call: { id: callId },
        artifact: {
          messages: [
            { role: 'system', message: 'Internal instructions' },
            { role: 'user', message: 'What does <sample> mean?' },
            { role: 'tool', message: 'Internal tool data' },
            { role: 'bot', message: 'An example & nothing else.' },
          ],
        },
      },
    };

    async function startSession(directoryId: string | null) {
      await adminDb.doc(`${root}/documents/source`).set({ title: 'Cells', directoryId });
      if (directoryId) await adminDb.doc(`${root}/directories/${directoryId}`).set({ name: 'Biology' });
      return createVoiceStudySession(OWNER_UID, 'source', directoryId);
    }

    it('checks the token, binds the call, and saves a partial transcript once after disconnect', async () => {
      const session = await startSession('original');
      expect(await saveVoiceStudyReport(undefined, report)).toMatchObject({ status: 401 });
      expect(await saveVoiceStudyReport(session.credential, report)).toMatchObject({ status: 503 });
      await session.bindCall(callId);
      const wrongCall = { message: { ...report.message, call: { id: '3a5070cc-994a-473a-8bb7-160fc307f9c6' } } };
      expect(await saveVoiceStudyReport(session.credential, wrongCall)).toMatchObject({ status: 403 });

      await adminDb.doc(`${root}/documents/source`).update({ directoryId: 'new-directory' });
      const disconnected = { message: { ...report.message, endedReason: 'customer-ended-call' } };
      const delivery = await Promise.all([
        saveVoiceStudyReport(session.credential, disconnected),
        saveVoiceStudyReport(session.credential, disconnected),
      ]);
      expect(delivery.map(({ outcome }) => outcome).sort()).toEqual(['already-processed', 'saved']);
      expect((await adminDb.doc(notePath).get()).data()).toEqual({
        directoryId: 'original', documentId: 'source', documentTitle: 'Cells', endedAt,
      });
      const html: unknown = (await adminDb.doc(contentPath).get()).get('html');
      expect(html).toContain('<strong>You</strong><br>What does &lt;sample&gt; mean?');
      expect(html).toContain('<strong>Voice Study</strong><br>An example &amp; nothing else.');
      expect(html).not.toContain('Internal');

      await adminDb.doc(`${root}/directories/original`).delete();
      await deleteVoiceStudyNotes(OWNER_UID, 'directoryId', 'original');
      expect((await adminDb.doc(notePath).get()).exists).toBe(false);
      expect((await adminDb.doc(contentPath).get()).exists).toBe(false);
      expect(await saveVoiceStudyReport(session.credential, report)).toMatchObject({ outcome: 'already-processed' });
      expect((await adminDb.doc(notePath).get()).exists).toBe(false);
    });

    it('skips empty calls and reports for deleted documents or directories', async () => {
      const empty = await startSession(null);
      await empty.bindCall(callId);
      expect(await saveVoiceStudyReport(empty.credential, { message: { ...report.message, artifact: {} } }))
        .toMatchObject({ outcome: 'empty' });
      const removedSource = await startSession(null);
      await removedSource.bindCall(callId);
      await adminDb.doc(`${root}/documents/source`).delete();
      expect(await saveVoiceStudyReport(removedSource.credential, report)).toMatchObject({ outcome: 'source-unavailable' });
      const removedDirectory = await startSession('original');
      await removedDirectory.bindCall(callId);
      await adminDb.doc(`${root}/directories/original`).delete();
      expect(await saveVoiceStudyReport(removedDirectory.credential, report)).toMatchObject({ outcome: 'source-unavailable' });
      expect((await adminDb.doc(notePath).get()).exists).toBe(false);

      const attached = await startSession(null);
      await attached.bindCall(callId);
      expect(await saveVoiceStudyReport(attached.credential, report)).toMatchObject({ outcome: 'saved' });
      await adminDb.doc(`${root}/documents/source`).delete();
      await deleteVoiceStudyNotes(OWNER_UID, 'documentId', 'source');
      expect((await adminDb.doc(notePath).get()).exists).toBe(false);
      expect((await adminDb.doc(contentPath).get()).exists).toBe(false);
    });

    it('allows only the verified owner to read and removes both records on delete', async () => {
      const session = await startSession(null);
      await session.bindCall(callId);
      const fallback = { message: { ...report.message, artifact: { transcript: 'User: Hello' } } };
      expect(await saveVoiceStudyReport(session.credential, fallback)).toMatchObject({ outcome: 'saved' });

      const owner = testEnv.authenticatedContext(OWNER_UID, { email_verified: true }).firestore();
      const other = testEnv.authenticatedContext(OTHER_UID, { email_verified: true }).firestore();
      const unverified = testEnv.authenticatedContext(OWNER_UID).firestore();
      const note = doc(owner, notePath);
      const content = doc(owner, contentPath);
      const privateSession = doc(owner, `voiceStudySessions/${session.credential.split('.')[0]}`);

      await assertSucceeds(getDocs(query(
        collection(owner, `${root}/notes`),
        where('documentId', '==', 'source'),
        orderBy('endedAt', 'desc'),
        orderBy(documentId(), 'desc'),
        limit(100),
      )));
      await assertFails(getDocs(collection(owner, `${root}/notes`)));
      await assertSucceeds(getDoc(note));
      await assertSucceeds(getDoc(content));
      await assertFails(getDoc(doc(other, notePath)));
      await assertFails(getDoc(doc(other, contentPath)));
      await assertFails(getDoc(doc(unverified, contentPath)));
      await assertFails(getDoc(privateSession));
      await assertFails(updateDoc(note, { documentId: 'elsewhere' }));
      await assertFails(updateDoc(content, { html: 'modified' }));
      await assertFails(deleteDoc(note));
      await assertFails(deleteDoc(content));

      const batch = writeBatch(owner);
      batch.delete(note);
      batch.delete(content);
      await assertSucceeds(batch.commit());
      expect(await saveVoiceStudyReport(session.credential, fallback)).toMatchObject({ outcome: 'already-processed' });
      expect((await adminDb.doc(notePath).get()).exists).toBe(false);
      expect((await adminDb.doc(contentPath).get()).exists).toBe(false);
    });
  });

  describe('Scratch pad notes', () => {
    const root = `users/${OWNER_UID}`;
    const notePath = `${root}/notes/scratch-pad-source-2`;
    const contentPath = `${notePath}/noteContent/html`;
    const source = adminDb.doc(`${root}/documents/source`);
    const question = 'Why is the membrane selective?';

    function check(attempt: { id?: string; question: string; answer: string; score: number; hint?: string }) {
      return saveScratchPadAttempt({
        userId: OWNER_UID, documentId: 'source', sectionIndex: 2, heading: 'Membranes',
        attempt: { id: randomUUID(), ...attempt },
      });
    }
    async function savedHtml() {
      return String((await adminDb.doc(contentPath).get()).get('html'));
    }

    beforeEach(async () => { await source.set({ title: 'Cells', directoryId: 'original' }); });
    it('keeps one note per scratch pad and lists each answer under its question', async () => {
      expect(await check({ question, answer: 'It has <holes>', score: 4, hint: 'Think & retry' }))
        .toBe('scratch-pad-source-2');
      await check({ question, answer: 'Lipid bilayer', score: 10 });
      await check({ question: 'What is a channel?', answer: 'A protein', score: 8 });

      expect((await adminDb.collection(`${root}/notes`).get()).size).toBe(1);
      expect((await adminDb.doc(notePath).get()).data()).toMatchObject({
        kind: 'scratchPad', heading: 'Membranes', documentId: 'source', documentTitle: 'Cells', directoryId: 'original',
      });
      const html = await savedHtml();
      expect(html.split(question)).toHaveLength(2);
      const order = [
        question, 'It has &lt;holes&gt;', '4/10', 'Think &amp; retry',
        'Lipid bilayer', '10/10', 'What is a channel?', 'A protein', '8/10',
      ].map((text) => html.indexOf(text));
      expect(order).not.toContain(-1);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('saves a retried answer once, under its own question', async () => {
      const attempt = { id: randomUUID(), question, answer: 'Saved late', score: 6 };
      await check({ question, answer: 'First', score: 5 });
      await check({ question: 'What is a channel?', answer: 'A protein', score: 8 });
      expect(await check(attempt)).toBe('scratch-pad-source-2');
      expect(await check(attempt)).toBe('scratch-pad-source-2');

      const html = await savedHtml();
      expect(html.split('Saved late')).toHaveLength(2);
      expect(html.split(question)).toHaveLength(2);
      expect(html.indexOf('Saved late')).toBeLessThan(html.indexOf('What is a channel?'));
    });

    it('keeps every answer when checks finish together', async () => {
      await Promise.all(['one', 'two', 'three'].map((answer) => check({ question, answer, score: 5 })));
      const html = await savedHtml();
      for (const answer of ['one', 'two', 'three']) expect(html).toContain(`<br>${answer}</p>`);
    });

    it('drops the oldest answers before the note outgrows Firestore', async () => {
      for (let index = 0; index < 20; index += 1) {
        await check({ question, answer: `#${index} ${'&'.repeat(9_000)}`, score: 5 });
      }
      const html = await savedHtml();
      expect(html).toContain('<br>#19 ');
      expect(html).not.toContain('<br>#0 ');
      expect(html).toContain(question);
    });

    it('moves with its document, survives its old folder, and is deleted with the document', async () => {
      await check({ question, answer: 'Lipids', score: 7 });
      await source.update({ directoryId: 'next' });
      await moveScratchPadNotes(OWNER_UID, 'source');
      expect((await adminDb.doc(notePath).get()).get('directoryId')).toBe('next');

      await deleteVoiceStudyNotes(OWNER_UID, 'directoryId', 'next');
      expect((await adminDb.doc(notePath).get()).exists).toBe(true);

      await source.delete();
      await deleteVoiceStudyNotes(OWNER_UID, 'documentId', 'source');
      expect((await adminDb.doc(notePath).get()).exists).toBe(false);
      expect((await adminDb.doc(contentPath).get()).exists).toBe(false);
      expect(await check({ question, answer: 'Too late', score: 7 })).toBeNull();
      expect((await adminDb.doc(notePath).get()).exists).toBe(false);
    });

    it('deletes every transcript in a folder that also holds many scratch pad notes', async () => {
      const batch = adminDb.batch();
      for (let index = 0; index < 260; index += 1) {
        batch.set(adminDb.doc(`${root}/notes/a-${index}`), { kind: 'scratchPad', directoryId: 'original' });
      }
      batch.set(adminDb.doc(`${root}/notes/z-call`), { directoryId: 'original' });
      await batch.commit();
      await deleteVoiceStudyNotes(OWNER_UID, 'directoryId', 'original');
      expect((await adminDb.doc(`${root}/notes/z-call`).get()).exists).toBe(false);
      expect((await adminDb.collection(`${root}/notes`).count().get()).data().count).toBe(260);
    });

    it('lets only the owner read it, and starts fresh after the owner deletes it', async () => {
      await check({ question, answer: 'First try', score: 3 });
      const owner = testEnv.authenticatedContext(OWNER_UID, { email_verified: true }).firestore();
      const other = testEnv.authenticatedContext(OTHER_UID, { email_verified: true }).firestore();
      await assertSucceeds(getDoc(doc(owner, contentPath)));
      await assertFails(getDoc(doc(other, contentPath)));
      await assertFails(updateDoc(doc(owner, contentPath), { html: 'modified' }));

      const batch = writeBatch(owner);
      batch.delete(doc(owner, notePath));
      batch.delete(doc(owner, contentPath));
      await assertSucceeds(batch.commit());
      await check({ question, answer: 'Second try', score: 9 });
      expect(await savedHtml()).not.toContain('First try');
    });
  });

  describe('documents', () => {
    const documentId = 'doc-1';

    beforeEach(async () => {
      await seedDocument(OWNER_UID, documentId);
    });

    it('allows owner get', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        getDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/documents/${documentId}`),
        ),
      );
    });

    it('denies other-user get', async () => {
      const other = testEnv.authenticatedContext(OTHER_UID);
      await assertFails(
        getDoc(
          doc(other.firestore(), `users/${OWNER_UID}/documents/${documentId}`),
        ),
      );
    });

    it('denies unauthenticated get', async () => {
      const anon = testEnv.unauthenticatedContext();
      await assertFails(
        getDoc(
          doc(anon.firestore(), `users/${OWNER_UID}/documents/${documentId}`),
        ),
      );
    });

    it('allows bounded owner list', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const docsQuery = query(
        collection(owner.firestore(), `users/${OWNER_UID}/documents`),
        limit(100),
      );
      await assertSucceeds(getDocs(docsQuery));
    });

    it('denies owner list without limit', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const docsQuery = query(
        collection(owner.firestore(), `users/${OWNER_UID}/documents`),
      );
      await assertFails(getDocs(docsQuery));
    });

    it('denies owner list above max limit', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const docsQuery = query(
        collection(owner.firestore(), `users/${OWNER_UID}/documents`),
        limit(101),
      );
      await assertFails(getDocs(docsQuery));
    });

    it('denies client create but allows owner update and delete', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const docRef = doc(
        owner.firestore(),
        `users/${OWNER_UID}/documents/new-doc`,
      );

      await assertFails(setDoc(docRef, { title: 'blocked create' }));
      await assertSucceeds(
        updateDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/documents/${documentId}`),
          {
            title: 'Updated title',
          },
        ),
      );
      await assertSucceeds(
        deleteDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/documents/${documentId}`),
        ),
      );
    });

    it('denies client updates to generationStatus', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), `users/${OWNER_UID}/documents/doc-gen`),
          {
            title: 'Generated doc',
            generationStatus: 'completed',
          },
        );
      });

      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        updateDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/documents/doc-gen`),
          {
            generationStatus: 'failed',
          },
        ),
      );
    });

    it('denies client writes to the narratable check result but keeps other edits', async () => {
      const narratability = {
        status: 'narratable',
        spokenCharCount: 1200,
        contentHash: 'hash-1',
        schemaVersion: 1,
        checkedAt: '2026-11-21T00:00:00.000Z',
      };
      await seedDocument(OWNER_UID, 'doc-narrated', {
        title: 'Narrated',
        narratability,
      });

      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      const docRef = doc(
        owner.firestore(),
        `users/${OWNER_UID}/documents/doc-narrated`,
      );
      await assertFails(
        updateDoc(docRef, {
          narratability: { ...narratability, status: 'notNarratable' },
        }),
      );
      await assertFails(
        updateDoc(docRef, { 'narratability.contentHash': 'forged' }),
      );
      await assertSucceeds(updateDoc(docRef, { title: 'Renamed' }));
    });

    it('denies owner access to unknown nested subcollections', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(
            context.firestore(),
            `users/${OWNER_UID}/documents/${documentId}/notes/note-1`,
          ),
          { body: 'server-only note' },
        );
      });

      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        getDoc(
          doc(
            owner.firestore(),
            `users/${OWNER_UID}/documents/${documentId}/notes/note-1`,
          ),
        ),
      );
      await assertFails(
        setDoc(
          doc(
            owner.firestore(),
            `users/${OWNER_UID}/documents/${documentId}/notes/new-note`,
          ),
          { body: 'blocked create' },
        ),
      );
    });
  });

  describe('rules collection', () => {
    const ruleId = 'rule-1';

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), `users/${OWNER_UID}/rules/${ruleId}`),
          {
            name: 'Seed rule',
            content: 'Always explain concepts clearly.',
          },
        );
      });
    });

    it('allows bounded owner list', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const rulesQuery = query(
        collection(owner.firestore(), `users/${OWNER_UID}/rules`),
        limit(100),
      );
      await assertSucceeds(getDocs(rulesQuery));
    });

    it('allows owner client writes', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), `users/${OWNER_UID}/rules/new-rule`), {
          name: 'Client rule',
          content: 'Explain with examples.',
        }),
      );
      await assertSucceeds(
        updateDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/rules/${ruleId}`),
          {
            name: 'Updated rule',
          },
        ),
      );
      await assertSucceeds(
        deleteDoc(doc(owner.firestore(), `users/${OWNER_UID}/rules/${ruleId}`)),
      );
    });
  });

  describe('artifacts (quizzes)', () => {
    const quizId = 'quiz-1';

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), `users/${OWNER_UID}/quizzes/${quizId}`),
          {
            title: 'Seed quiz',
          },
        );
      });
    });

    it('allows bounded owner list up to 50', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const quizzesQuery = query(
        collection(owner.firestore(), `users/${OWNER_UID}/quizzes`),
        limit(50),
      );
      await assertSucceeds(getDocs(quizzesQuery));
    });

    it('denies owner list above artifact max', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const quizzesQuery = query(
        collection(owner.firestore(), `users/${OWNER_UID}/quizzes`),
        limit(51),
      );
      await assertFails(getDocs(quizzesQuery));
    });

    it('denies client create but allows owner delete', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        setDoc(doc(owner.firestore(), `users/${OWNER_UID}/quizzes/new-quiz`), {
          title: 'blocked',
        }),
      );
      await assertSucceeds(
        deleteDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/quizzes/${quizId}`),
        ),
      );
    });

    it('denies client updates to generationStatus', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), `users/${OWNER_UID}/quizzes/quiz-gen`),
          {
            title: 'Generated quiz',
            generationStatus: 'completed',
          },
        );
      });

      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        updateDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/quizzes/quiz-gen`),
          {
            generationStatus: 'failed',
          },
        ),
      );
    });
  });

  describe('server-only collections', () => {
    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const firestore = context.firestore();
        await setDoc(
          doc(firestore, `users/${OWNER_UID}/generationJobs/job-1`),
          {
            status: 'completed',
          },
        );
        await setDoc(
          doc(firestore, `users/${OWNER_UID}/interactionStats/stat-1`),
          {
            totalSeconds: 120,
          },
        );
        await setDoc(
          doc(firestore, `users/${OWNER_UID}/learningEvents/event-1`),
          {
            type: 'quiz_answer',
          },
        );
      });
    });

    it('denies owner read, list, and write on generationJobs', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        getDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/generationJobs/job-1`),
        ),
      );
      await assertFails(
        getDocs(
          query(
            collection(owner.firestore(), `users/${OWNER_UID}/generationJobs`),
            limit(1),
          ),
        ),
      );
      await assertFails(
        setDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/generationJobs/new-job`),
          {
            status: 'pending',
          },
        ),
      );
    });

    it('allows owner read and create on interactionStats and learningEvents', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        getDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/interactionStats/stat-1`),
        ),
      );
      await assertSucceeds(
        getDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/learningEvents/event-1`),
        ),
      );
      await assertSucceeds(
        setDoc(
          doc(owner.firestore(), `users/${OWNER_UID}/learningEvents/event-2`),
          {
            type: 'quiz_answer',
          },
        ),
      );
    });
  });

  describe('study days', () => {
    const day = {
      intervals: [1_700_000_000_000, 1_700_000_600_000],
      pieceIds: { 'abc:1700000000000': true },
      totalSeconds: 600,
      sessionCount: 1,
      updatedAt: new Date(),
    };
    const path = (uid: string, date: string) =>
      `users/${uid}/studyDays/${date}`;

    it('lets a verified owner write, read and list their own days', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      await assertSucceeds(
        setDoc(doc(owner.firestore(), path(OWNER_UID, '2026-12-09')), day),
      );
      await assertSucceeds(
        getDoc(doc(owner.firestore(), path(OWNER_UID, '2026-12-09'))),
      );
      await assertSucceeds(
        getDocs(
          query(
            collection(owner.firestore(), `users/${OWNER_UID}/studyDays`),
            limit(10),
          ),
        ),
      );
    });

    it('keeps other users and unverified owners out', async () => {
      const other = testEnv.authenticatedContext(OTHER_UID, {
        email_verified: true,
      });
      await assertFails(
        setDoc(doc(other.firestore(), path(OWNER_UID, '2026-12-09')), day),
      );
      await assertFails(
        getDoc(doc(other.firestore(), path(OWNER_UID, '2026-12-09'))),
      );
      const unverified = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        setDoc(doc(unverified.firestore(), path(OWNER_UID, '2026-12-09')), day),
      );
    });

    it('rejects malformed days', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      const write = (date: string, data: Record<string, unknown>) =>
        setDoc(doc(owner.firestore(), path(OWNER_UID, date)), data);
      await assertFails(write('yesterday', day));
      await assertFails(write('2026-12-09', { ...day, extra: 1 }));
      await assertFails(write('2026-12-09', { ...day, intervals: [1, 2, 3] }));
      await assertFails(write('2026-12-09', { ...day, totalSeconds: 90_001 }));
      await assertFails(write('2026-12-09', { ...day, totalSeconds: -1 }));
      await assertFails(write('2026-12-09', { ...day, pieceIds: [] }));
      await assertFails(
        write('2026-12-09', {
          ...day,
          intervals: Array.from({ length: 502 }, (_, i) => i),
        }),
      );
    });

    it('never lets a day be deleted', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      await assertSucceeds(
        setDoc(doc(owner.firestore(), path(OWNER_UID, '2026-12-09')), day),
      );
      await assertFails(
        deleteDoc(doc(owner.firestore(), path(OWNER_UID, '2026-12-09'))),
      );
    });
  });

  describe('document narrations', () => {
    const narrationPath = `users/${OWNER_UID}/narrations/doc-1`;

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), narrationPath), {
          documentId: 'doc-1',
          status: 'ready',
          parts: [],
        });
      });
    });

    it('allows the owner to read one narration', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      await assertSucceeds(getDoc(doc(owner.firestore(), narrationPath)));
    });

    it('denies listing and client writes', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      await assertFails(
        getDocs(
          query(
            collection(owner.firestore(), `users/${OWNER_UID}/narrations`),
            limit(10),
          ),
        ),
      );
      await assertFails(
        setDoc(doc(owner.firestore(), narrationPath), {
          status: 'ready',
          parts: [],
        }),
      );
      await assertFails(
        updateDoc(doc(owner.firestore(), narrationPath), { status: 'failed' }),
      );
      await assertFails(deleteDoc(doc(owner.firestore(), narrationPath)));
    });

    it('denies another user', async () => {
      const other = testEnv.authenticatedContext(OTHER_UID, {
        email_verified: true,
      });
      await assertFails(getDoc(doc(other.firestore(), narrationPath)));
    });
  });

  describe('library search records', () => {
    const recordPath = `users/${OWNER_UID}/searchRecords/document_doc-1`;
    const recordsPath = `users/${OWNER_UID}/searchRecords`;

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), recordPath), {
          itemType: 'document',
          sourceId: 'doc-1',
          title: 'Seed document',
          deleted: false,
        });
      });
    });

    it('allows owner get and bounded list', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      await assertSucceeds(getDoc(doc(owner.firestore(), recordPath)));
      await assertSucceeds(
        getDocs(query(collection(owner.firestore(), recordsPath), limit(100))),
      );
    });

    it('denies unbounded and oversized list', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      await assertFails(getDocs(collection(owner.firestore(), recordsPath)));
      await assertFails(
        getDocs(query(collection(owner.firestore(), recordsPath), limit(101))),
      );
    });

    it('denies client writes', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      await assertFails(
        setDoc(doc(owner.firestore(), recordPath), { title: 'Changed' }),
      );
      await assertFails(deleteDoc(doc(owner.firestore(), recordPath)));
    });

    it('denies another user', async () => {
      const other = testEnv.authenticatedContext(OTHER_UID, {
        email_verified: true,
      });
      await assertFails(getDoc(doc(other.firestore(), recordPath)));
      await assertFails(
        getDocs(query(collection(other.firestore(), recordsPath), limit(10))),
      );
    });
  });

  describe('retired chat transcripts', () => {
    const directoryId = 'dir-1';
    const threadPath = `users/${OWNER_UID}/directories/${directoryId}/chat/thread`;
    const messagePath = `${threadPath}/messages/msg-1`;

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const firestore = context.firestore();
        await setDoc(
          doc(firestore, `users/${OWNER_UID}/directories/${directoryId}`),
          {
            name: 'Study folder',
            level: 0,
          },
        );
        await setDoc(doc(firestore, threadPath), {
          summary: 'Previous chat summary',
        });
        await setDoc(doc(firestore, messagePath), {
          role: 'user',
          content: 'Hello',
        });
      });
    });

    it('denies owner reads and writes on threads and messages', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, {
        email_verified: true,
      });
      const firestore = owner.firestore();

      await assertFails(getDoc(doc(firestore, threadPath)));
      await assertFails(
        updateDoc(doc(firestore, threadPath), { selectedSourceIds: ['doc-1'] }),
      );
      await assertFails(
        setDoc(
          doc(
            firestore,
            `users/${OWNER_UID}/directories/${directoryId}/chat/new-thread`,
          ),
          { selectedDocumentIds: ['doc-1'] },
        ),
      );
      await assertFails(deleteDoc(doc(firestore, threadPath)));

      await assertFails(getDoc(doc(firestore, messagePath)));
      await assertFails(
        getDocs(
          query(collection(firestore, `${threadPath}/messages`), limit(10)),
        ),
      );
      await assertFails(
        setDoc(doc(firestore, `${threadPath}/messages/new-msg`), {
          role: 'user',
          content: 'blocked',
        }),
      );
      await assertFails(deleteDoc(doc(firestore, messagePath)));
    });
  });

  describe('agent threads and turns', () => {
    const threadId = 'thread-0001';
    const turnId = 'turn-0001';
    const threadPath = `users/${OWNER_UID}/agentThreads/${threadId}`;
    const turnPath = `${threadPath}/turns/${turnId}`;
    const verified = { email_verified: true };

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const firestore = context.firestore();
        await setDoc(doc(firestore, threadPath), {
          userId: OWNER_UID,
          scope: 'workspace',
          activeTurnId: turnId,
        });
        await setDoc(doc(firestore, `${threadPath}/messages/user-${turnId}`), {
          role: 'user',
          content: 'Hello',
        });
        await setDoc(doc(firestore, turnPath), {
          status: 'running',
          reply: 'Partial',
        });
        await setDoc(
          doc(
            firestore,
            `users/${OWNER_UID}/agentCheckpoints/${threadId}:${turnId}`,
          ),
          { turnKey: `${threadId}:${turnId}` },
        );
      });
    });

    it('lets the verified owner read the thread, its messages and one turn', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, verified);
      await assertSucceeds(getDoc(doc(owner.firestore(), threadPath)));
      await assertSucceeds(
        getDoc(doc(owner.firestore(), `${threadPath}/messages/user-${turnId}`)),
      );
      await assertSucceeds(getDoc(doc(owner.firestore(), turnPath)));
    });

    it('allows only the verified owner to get a library proposal and denies client approvals', async () => {
      const path = `${threadPath}/libraryProposals/${turnId}`;
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), path), { status: 'pending' });
      });
      const owner = testEnv
        .authenticatedContext(OWNER_UID, verified)
        .firestore();
      const other = testEnv
        .authenticatedContext(OTHER_UID, verified)
        .firestore();

      await assertSucceeds(getDoc(doc(owner, path)));
      await assertFails(getDoc(doc(other, path)));
      await assertFails(
        getDocs(collection(owner, `${threadPath}/libraryProposals`)),
      );
      await assertFails(updateDoc(doc(owner, path), { status: 'applying' }));
    });

    it('denies listing turns and every client write', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID, verified);
      await assertFails(
        getDocs(
          query(collection(owner.firestore(), `${threadPath}/turns`), limit(5)),
        ),
      );
      await assertFails(
        updateDoc(doc(owner.firestore(), turnPath), { cancelRequested: true }),
      );
      await assertFails(
        setDoc(doc(owner.firestore(), `${threadPath}/turns/turn-0002`), {
          status: 'queued',
        }),
      );
      await assertFails(
        updateDoc(doc(owner.firestore(), threadPath), { activeTurnId: null }),
      );
      await assertFails(
        setDoc(
          doc(owner.firestore(), `${threadPath}/messages/assistant-${turnId}`),
          {
            role: 'assistant',
            content: 'forged',
          },
        ),
      );
    });

    it('denies other users, unverified owners and checkpoint reads', async () => {
      const other = testEnv.authenticatedContext(OTHER_UID, verified);
      await assertFails(getDoc(doc(other.firestore(), turnPath)));

      const unverified = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(getDoc(doc(unverified.firestore(), turnPath)));

      const owner = testEnv.authenticatedContext(OWNER_UID, verified);
      await assertFails(
        getDoc(
          doc(
            owner.firestore(),
            `users/${OWNER_UID}/agentCheckpoints/${threadId}:${turnId}`,
          ),
        ),
      );
    });
  });

  describe('adminSettings', () => {
    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'adminSettings/featureFlags'), {
          supportEnabled: false,
        });
        await setDoc(doc(context.firestore(), 'adminSettings/llmGeneration'), {
          temperature: 0.2,
        });
      });
    });

    it('allows authenticated read of featureFlags', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        getDoc(doc(owner.firestore(), 'adminSettings/featureFlags')),
      );
    });

    it('denies unauthenticated read of featureFlags', async () => {
      const anon = testEnv.unauthenticatedContext();
      await assertFails(
        getDoc(doc(anon.firestore(), 'adminSettings/featureFlags')),
      );
    });

    it('denies client write of featureFlags', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        setDoc(doc(owner.firestore(), 'adminSettings/featureFlags'), {
          supportEnabled: true,
        }),
      );
    });

    it('denies client read of llmGeneration', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        getDoc(doc(owner.firestore(), 'adminSettings/llmGeneration')),
      );
    });
  });

  describe('artifact evaluation isolation', () => {
    it('keeps evaluation records, budgets, labeled questions, experiments, and settings inaccessible to client SDKs', async () => {
      const paths = ['artifactEvaluations/eval-1', 'artifactEvaluationUsage/2026-12-23', 'artifactGoldenCases/case-1', 'artifactExperiments/experiment-1', 'artifactExperiments/experiment-1/reviews/0-quiz', 'adminSettings/artifactEvaluationSettings'];
      await testEnv.withSecurityRulesDisabled(async (context) => {
        for (const path of paths) await setDoc(doc(context.firestore(), path), { userId: OWNER_UID });
      });
      for (const actor of [testEnv.authenticatedContext(OWNER_UID), testEnv.authenticatedContext('admin-user', { role: 'admin' })]) {
        for (const path of paths) {
          await assertFails(getDoc(doc(actor.firestore(), path)));
          await assertFails(setDoc(doc(actor.firestore(), path), { enabled: true }));
        }
        await assertFails(getDocs(collection(actor.firestore(), 'artifactEvaluations')));
      }
    });
  });

  it('prevents a learner from changing external quiz generation provenance', async () => {
    const path = `users/${OWNER_UID}/diagramQuizzes/eval-origin`;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), path), { title: 'Quiz', generationStatus: 'pending' });
    });
    const learner = testEnv.authenticatedContext(OWNER_UID, { email_verified: true });
    await assertSucceeds(updateDoc(doc(learner.firestore(), path), { title: 'Updated quiz' }));
    await assertFails(updateDoc(doc(learner.firestore(), path), { generationOrigin: 'externalApi' }));
  });

  describe('support commands and lean tickets', () => {
    it('atomically creates a ticket and its attachment command', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const db = owner.firestore();
      const batch = writeBatch(db);
      const ticketId = randomUUID();
      batch.set(doc(db, 'supportCommands', ticketId), {
        type: 'CreateTicket', userId: OWNER_UID, write_id: 'w1',
        payload: { category: 'bug', query: 'Failed', attachmentCount: 3 },
      });
      batch.set(doc(db, 'supportTickets', ticketId), {
        userId: OWNER_UID, category: 'bug', status: 'open', title: 'Failed',
        attachments: [{ slot: 0, status: 'pending' }],
      });
      await assertSucceeds(batch.commit());
    });

    it('rejects out-of-range attachment counts', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      for (const count of [4, -1, 1.5, '1']) {
        await assertFails(setDoc(doc(owner.firestore(), 'supportCommands', randomUUID()), {
          type: 'CreateTicket', userId: OWNER_UID, write_id: 'w2',
          payload: { category: 'billing', query: 'Failed', attachmentCount: count },
        }));
      }
    });

    it('allows owner create of supportCommands', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/cmd-1'), {
          type: 'AskHowItWorks',
          userId: OWNER_UID,
          write_id: 'w1',
          payload: { query: 'How do credits work?' },
        }),
      );
    });

    it('allows MarkAskResolved when ask command is owned AskHowItWorks', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/ask-for-mark'), {
          type: 'AskHowItWorks',
          userId: OWNER_UID,
          write_id: 'w-ask-mark',
          payload: { query: 'Credits?' },
        }),
      );
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/mark-1'), {
          type: 'MarkAskResolved',
          userId: OWNER_UID,
          write_id: 'w-mark-1',
          payload: { askCommandId: 'ask-for-mark' },
        }),
      );
    });

    it('allows FollowUpAsk when ask command is owned AskHowItWorks', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/ask-for-follow'), {
          type: 'AskHowItWorks',
          userId: OWNER_UID,
          write_id: 'w-ask-follow',
          payload: { query: 'Credits?' },
        }),
      );
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/follow-1'), {
          type: 'FollowUpAsk',
          userId: OWNER_UID,
          write_id: 'w-follow-1',
          payload: {
            askCommandId: 'ask-for-follow',
            query: 'What about plans?',
          },
        }),
      );
    });

    it('denies FollowUpAsk for another users ask command', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/ask-follow-other'), {
          type: 'AskHowItWorks',
          userId: OWNER_UID,
          write_id: 'w-ask-follow-other',
          payload: { query: 'Plan?' },
        }),
      );
      const other = testEnv.authenticatedContext(OTHER_UID);
      await assertFails(
        setDoc(doc(other.firestore(), 'supportCommands/follow-bad'), {
          type: 'FollowUpAsk',
          userId: OTHER_UID,
          write_id: 'w-follow-bad',
          payload: { askCommandId: 'ask-follow-other', query: 'More?' },
        }),
      );
    });

    it('allows owner read of supportAskResults messages subcollection', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'supportAskResults/ask-read'), {
          userId: OWNER_UID,
          query: 'Q',
        });
        await setDoc(
          doc(context.firestore(), 'supportAskResults/ask-read/messages/m1'),
          {
            authorType: 'user',
            body: 'Q',
            createdAt: '2026-09-27T00:00:00.000Z',
          },
        );
      });
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        getDocs(
          query(
            collection(
              owner.firestore(),
              'supportAskResults/ask-read/messages',
            ),
            limit(10),
          ),
        ),
      );
    });

    it('denies MarkAskResolved for another users ask command', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/ask-other'), {
          type: 'AskHowItWorks',
          userId: OWNER_UID,
          write_id: 'w-ask-other',
          payload: { query: 'Plan?' },
        }),
      );
      const other = testEnv.authenticatedContext(OTHER_UID);
      await assertFails(
        setDoc(doc(other.firestore(), 'supportCommands/mark-bad'), {
          type: 'MarkAskResolved',
          userId: OTHER_UID,
          write_id: 'w-mark-bad',
          payload: { askCommandId: 'ask-other' },
        }),
      );
    });

    it('denies create with another userId', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        setDoc(doc(owner.firestore(), 'supportCommands/cmd-2'), {
          type: 'AskHowItWorks',
          userId: OTHER_UID,
          write_id: 'w1',
        }),
      );
    });

    it('denies CreateTicket with category how_it_works', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        setDoc(doc(owner.firestore(), 'supportCommands/hiw-ticket'), {
          type: 'CreateTicket',
          userId: OWNER_UID,
          write_id: 'w-hiw',
          payload: { category: 'how_it_works', query: 'How?' },
        }),
      );
    });

    it('denies CreateTicket with askCommandId', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(
          doc(owner.firestore(), 'supportCommands/ask-for-escalate-deny'),
          {
            type: 'AskHowItWorks',
            userId: OWNER_UID,
            write_id: 'w-ask-esc',
            payload: { query: 'Credits?' },
          },
        ),
      );
      await assertFails(
        setDoc(doc(owner.firestore(), 'supportCommands/escalate-deny'), {
          type: 'CreateTicket',
          userId: OWNER_UID,
          write_id: 'w-esc',
          payload: {
            category: 'bug',
            query: 'Credits?',
            askCommandId: 'ask-for-escalate-deny',
          },
        }),
      );
    });

    it('denies lean ticket create without matching CreateTicket command', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        setDoc(doc(owner.firestore(), 'supportTickets/t1'), {
          userId: OWNER_UID,
          status: 'open',
          title: 'Help',
          category: 'bug',
        }),
      );
    });

    it('allows lean ticket create when CreateTicket command exists with same id', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/ticket-create-1'), {
          type: 'CreateTicket',
          userId: OWNER_UID,
          write_id: 'w-create-1',
          payload: { category: 'bug', query: 'Something broke' },
        }),
      );
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportTickets/ticket-create-1'), {
          userId: OWNER_UID,
          userEmail: 'owner@example.com',
          status: 'open',
          title: 'Something broke',
          category: 'bug',
          createdAt: '2026-09-27T00:00:00.000Z',
          updatedAt: '2026-09-27T00:00:00.000Z',
          lastMessagePreview: 'Something broke',
          write_id: 'w-create-1',
        }),
      );
    });

    it('denies lean ticket create when command is not CreateTicket', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/cmd-ask-only'), {
          type: 'AskHowItWorks',
          userId: OWNER_UID,
          write_id: 'w-ask',
          payload: { query: 'How?' },
        }),
      );
      await assertFails(
        setDoc(doc(owner.firestore(), 'supportTickets/cmd-ask-only'), {
          userId: OWNER_UID,
          status: 'open',
          title: 'How?',
          category: 'how_it_works',
        }),
      );
    });

    it('denies lean ticket create for another users CreateTicket command', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), 'supportCommands/shared-cmd'), {
          type: 'CreateTicket',
          userId: OWNER_UID,
          write_id: 'w-shared',
          payload: { category: 'billing', query: 'Charge' },
        }),
      );
      const other = testEnv.authenticatedContext(OTHER_UID);
      await assertFails(
        setDoc(doc(other.firestore(), 'supportTickets/shared-cmd'), {
          userId: OTHER_UID,
          status: 'open',
          title: 'Charge',
          category: 'billing',
        }),
      );
    });

    it('lets an owner read and write only their own supportReads document', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const other = testEnv.authenticatedContext(OTHER_UID);
      await assertSucceeds(
        setDoc(doc(owner.firestore(), `supportReads/${OWNER_UID}`), {
          baselineAt: '2026-12-07T10:00:00.000Z',
          tickets: { t1: '2026-12-07T10:05:00.000Z' },
          asks: {},
        }),
      );
      await assertSucceeds(
        getDoc(doc(owner.firestore(), `supportReads/${OWNER_UID}`)),
      );
      await assertFails(
        getDoc(doc(other.firestore(), `supportReads/${OWNER_UID}`)),
      );
      await assertFails(
        setDoc(doc(other.firestore(), `supportReads/${OWNER_UID}`), {
          tickets: {},
        }),
      );
    });

    it('rejects supportReads documents with unknown fields or wrong shapes', async () => {
      const owner = testEnv.authenticatedContext(OWNER_UID);
      const ref = doc(owner.firestore(), `supportReads/${OWNER_UID}`);
      await assertFails(setDoc(ref, { tickets: {}, extra: true }));
      await assertFails(setDoc(ref, { tickets: 'nope' }));
      await assertFails(setDoc(ref, { baselineAt: 5 }));
    });

    it('denies deleting or listing supportReads', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), `supportReads/${OWNER_UID}`), {
          tickets: {},
        });
      });
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertFails(
        deleteDoc(doc(owner.firestore(), `supportReads/${OWNER_UID}`)),
      );
      await assertFails(
        getDocs(query(collection(owner.firestore(), 'supportReads'), limit(5))),
      );
    });

    it('allows owner read of lean ticket', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'supportTickets/t1'), {
          userId: OWNER_UID,
          status: 'open',
        });
      });
      const owner = testEnv.authenticatedContext(OWNER_UID);
      await assertSucceeds(getDoc(doc(owner.firestore(), 'supportTickets/t1')));
    });
  });
});

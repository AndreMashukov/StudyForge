import { randomUUID } from 'node:crypto';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import {
  initializeApp as initializeClient,
  deleteApp as deleteClient,
} from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
} from 'firebase/functions';
import {
  connectFirestoreEmulator,
  doc,
  getFirestore,
  onSnapshot,
} from 'firebase/firestore';
import {
  deleteApp,
  getApps,
  initializeApp,
  type App,
} from 'firebase-admin/app';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { buildDirectoryItemId } from '@shared-types';
import { DocumentService } from '@study-forge/backend-documents/document-storage';
import {
  findLibraryDocuments,
  libraryCollections,
  libraryProposalRef,
} from './library-change-firestore';
import {
  libraryChangeRequestSchema,
  type LibraryChangeRequest,
} from './library-change-plan';
import {
  prepareAgentDelete,
  approveAgentLibraryChanges,
  prepareLibraryProposal,
  runAgentLibraryChanges,
  writeLibraryProposal,
} from './library-change-service';

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'library change approval in Firestore',
  () => {
    let app: App | undefined;
    const threadId = 'library-thread';
    const proposalId = 'library-proposal';
    const projectId = 'demo-study-forge-rules-test';

    beforeAll(() => {
      if (!getApps().length) app = initializeApp({ projectId });
    });
    afterAll(async () => {
      if (app) await deleteApp(app);
    });

    async function seed() {
      const userId = randomUUID();
      const inbox = FirestorePaths.directory(userId, 'inbox');
      const web = FirestorePaths.directory(userId, 'web');
      await Promise.all([
        inbox.set({
          name: 'Inbox',
          path: '/Inbox',
          parentId: null,
          documentCount: 1,
          quizCount: 1,
        }),
        web.set({
          name: 'Web',
          path: '/Web',
          parentId: null,
          matchQuizCount: 1,
        }),
        FirestorePaths.document(userId, 'react').set({
          title: 'Frontend rendering',
          directoryId: 'inbox',
          description: 'UI notes',
        }),
        FirestorePaths.quiz(userId, 'quiz').set({
          title: 'React quiz',
          directoryId: 'inbox',
          documentId: 'react',
          documentIds: ['react', 'other'],
        }),
        FirestorePaths.matchQuiz(userId, 'delete-me').set({
          title: 'Old quiz',
          directoryId: 'web',
          documentId: 'other',
        }),
        FirestorePaths.agentThread(userId, threadId).set({
          scope: 'workspace',
        }),
      ]);
      return { userId, inbox, web };
    }

    async function preview(userId: string, request: LibraryChangeRequest) {
      const ref = libraryProposalRef(userId, threadId, proposalId);
      const plan = await prepareLibraryProposal(
        userId,
        threadId,
        proposalId,
        request,
      );
      await ref.firestore.runTransaction(async (transaction) => {
        writeLibraryProposal(
          transaction,
          userId,
          threadId,
          proposalId,
          plan,
          new Date(),
        );
      });
      return ref;
    }

    it('applies a grouped move and delete once with concurrent approvals and worker deliveries', async () => {
      const { userId, inbox, web } = await seed();
      const ref = await preview(
        userId,
        libraryChangeRequestSchema.parse({
          folders: [{ key: 'react', name: 'React', parentId: 'web' }],
          moves: [
            { itemType: 'document', id: 'react', newFolderKey: 'react' },
            { itemType: 'quiz', id: 'quiz', destinationId: 'web' },
          ],
          deletes: [{ itemType: 'matchQuiz', id: 'delete-me' }],
        }),
      );
      const approve = () =>
        approveAgentLibraryChanges(userId, { threadId, proposalId });
      const run = () => runAgentLibraryChanges(userId, threadId, proposalId);

      expect((await ref.get()).get('status')).toBe('pending');
      expect(
        (await FirestorePaths.document(userId, 'react').get()).get(
          'directoryId',
        ),
      ).toBe('inbox');
      await expect(
        approveAgentLibraryChanges('other-user', { threadId, proposalId }),
      ).rejects.toThrow('not found');
      await Promise.all([approve(), approve()]);
      await Promise.all([run(), run()]);
      await run();

      const [proposal, source, destination, document, quiz, deleted] =
        await Promise.all([
          ref.get(),
          inbox.get(),
          web.get(),
          FirestorePaths.document(userId, 'react').get(),
          FirestorePaths.quiz(userId, 'quiz').get(),
          FirestorePaths.matchQuiz(userId, 'delete-me').get(),
        ]);
      const reactFolderId = document.get('directoryId');
      const [reactFolder, documentIndex, quizIndex] = await Promise.all([
        FirestorePaths.directory(userId, reactFolderId).get(),
        FirestorePaths.directoryItem(
          userId,
          reactFolderId,
          buildDirectoryItemId('document', 'react'),
        ).get(),
        FirestorePaths.directoryItem(
          userId,
          'web',
          buildDirectoryItemId('quiz', 'quiz'),
        ).get(),
      ]);

      expect(proposal.data()).toMatchObject({
        status: 'completed',
        completedCount: 4,
      });
      expect(source.data()).toMatchObject({ documentCount: 0, quizCount: 0 });
      expect(destination.data()).toMatchObject({
        childCount: 1,
        quizCount: 1,
        matchQuizCount: 0,
      });
      expect(reactFolder.data()).toMatchObject({
        documentCount: 1,
        path: '/Web/React',
      });
      expect(documentIndex.get('sourceId')).toBe('react');
      expect(quizIndex.get('sourceId')).toBe('quiz');
      expect(quiz.data()).toMatchObject({
        directoryId: 'web',
        documentId: 'react',
        documentIds: ['react', 'other'],
      });
      expect(deleted.exists).toBe(false);
    }, 20_000);

    it('moves a folder and its descendants without rewriting the contents', async () => {
      const { userId, inbox, web } = await seed();
      const child = FirestorePaths.directory(userId, 'child');
      const document = FirestorePaths.document(userId, 'react');
      await child.set({
        name: 'Child',
        parentId: 'inbox',
        path: '/Inbox/Child',
        level: 1,
      });
      const ref = await preview(
        userId,
        libraryChangeRequestSchema.parse({
          moves: [{ itemType: 'directory', id: 'inbox', destinationId: 'web' }],
        }),
      );
      const before = (await document.get()).updateTime;

      await approveAgentLibraryChanges(userId, { threadId, proposalId });
      await runAgentLibraryChanges(userId, threadId, proposalId);

      expect((await ref.get()).data()).toMatchObject({
        status: 'completed',
        completedCount: 1,
      });
      expect((await inbox.get()).data()).toMatchObject({
        parentId: 'web',
        level: 1,
        path: '/Web/Inbox',
      });
      expect((await child.get()).data()).toMatchObject({
        parentId: 'inbox',
        level: 2,
        path: '/Web/Inbox/Child',
      });
      expect((await web.get()).get('childCount')).toBe(1);
      expect((await document.get()).updateTime).toEqual(before);
    }, 20_000);

    it('marks an affected folder stale if a new item appears before approval', async () => {
      const { userId, web } = await seed();
      const ref = await preview(
        userId,
        libraryChangeRequestSchema.parse({
          deletes: [{ itemType: 'directory', id: 'web' }],
        }),
      );
      const newItem = libraryCollections.sequenceQuiz(userId).doc('new-item');
      await newItem.set({ title: 'New item', directoryId: 'web' });

      await approveAgentLibraryChanges(userId, { threadId, proposalId });
      await runAgentLibraryChanges(userId, threadId, proposalId);

      expect((await ref.get()).data()).toMatchObject({
        status: 'stale',
        completedCount: 0,
      });
      expect((await web.get()).exists).toBe(true);
      expect((await newItem.get()).exists).toBe(true);
    }, 20_000);

    it('resumes committed cleanup after a transient Storage failure', async () => {
      const { userId, inbox } = await seed();
      const ref = await preview(
        userId,
        libraryChangeRequestSchema.parse({
          deletes: [{ itemType: 'directory', id: 'inbox' }],
        }),
      );
      const cleanup = vi
        .spyOn(DocumentService, 'deleteDocument')
        .mockRejectedValueOnce(new Error('Storage unavailable'))
        .mockResolvedValue(undefined);
      try {
        await approveAgentLibraryChanges(userId, { threadId, proposalId });
        await expect(
          runAgentLibraryChanges(userId, threadId, proposalId),
        ).rejects.toThrow('Storage unavailable');

        expect((await ref.get()).data()).toMatchObject({
          status: 'applying',
          completedCount: 2,
          failedAttempts: 1,
          cleanup: { kind: 'document', id: 'react' },
        });
        expect((await inbox.get()).exists).toBe(true);
        expect(
          (await FirestorePaths.document(userId, 'react').get()).exists,
        ).toBe(false);

        await runAgentLibraryChanges(userId, threadId, proposalId);
        await runAgentLibraryChanges(userId, threadId, proposalId);
        expect((await ref.get()).data()).toMatchObject({
          status: 'completed',
          completedCount: 3,
        });
        expect((await ref.get()).get('cleanup')).toBeUndefined();
        expect((await inbox.get()).exists).toBe(false);
        expect(cleanup.mock.calls).toEqual([
          [userId, 'react'],
          [userId, 'react'],
        ]);
      } finally {
        cleanup.mockRestore();
      }
    }, 20_000);

    it('keeps an approved proposal retryable when Firestore aborts a transaction', async () => {
      const { userId } = await seed();
      const ref = await preview(
        userId,
        libraryChangeRequestSchema.parse({
          moves: [{ itemType: 'quiz', id: 'quiz', destinationId: 'web' }],
        }),
      );
      await approveAgentLibraryChanges(userId, { threadId, proposalId });
      const aborted = Object.assign(new Error('ABORTED'), { code: 10 });
      const transaction = vi
        .spyOn(ref.firestore, 'runTransaction')
        .mockRejectedValueOnce(aborted);
      try {
        await expect(
          runAgentLibraryChanges(userId, threadId, proposalId),
        ).rejects.toBe(aborted);
      } finally {
        transaction.mockRestore();
      }
      expect((await ref.get()).data()).toMatchObject({
        status: 'applying',
        completedCount: 0,
        failedAttempts: 1,
      });

      await runAgentLibraryChanges(userId, threadId, proposalId);
      expect((await ref.get()).data()).toMatchObject({
        status: 'completed',
        completedCount: 1,
      });
    }, 20_000);

    it('stops after exhausting cleanup retries and leaves later changes pending', async () => {
      const { userId, inbox } = await seed();
      const ref = await preview(
        userId,
        libraryChangeRequestSchema.parse({
          deletes: [{ itemType: 'directory', id: 'inbox' }],
        }),
      );
      const cleanup = vi
        .spyOn(DocumentService, 'deleteDocument')
        .mockRejectedValue(new Error('Storage unavailable'));
      try {
        await approveAgentLibraryChanges(userId, { threadId, proposalId });
        for (let attempt = 1; attempt < 5; attempt += 1) {
          await expect(
            runAgentLibraryChanges(userId, threadId, proposalId),
          ).rejects.toThrow('Storage unavailable');
        }
        await runAgentLibraryChanges(userId, threadId, proposalId);
        await runAgentLibraryChanges(userId, threadId, proposalId);

        expect((await ref.get()).data()).toMatchObject({
          status: 'failed',
          completedCount: 2,
          failedAttempts: 5,
          cleanup: { kind: 'document', id: 'react' },
          error: expect.stringContaining('cleanup did not finish'),
        });
        expect((await inbox.get()).exists).toBe(true);
        expect(cleanup).toHaveBeenCalledTimes(5);
        expect((await ref.get()).get('canRetry')).toBe(true);
        cleanup.mockResolvedValue(undefined);
        await approveAgentLibraryChanges(userId, {
          threadId,
          proposalId,
          retry: true,
        });
        expect((await ref.collection('retries').get()).size).toBe(1);
        await runAgentLibraryChanges(userId, threadId, proposalId);
        expect((await ref.get()).get('status')).toBe('completed');
        expect((await inbox.get()).exists).toBe(false);
      } finally {
        cleanup.mockRestore();
      }
    }, 20_000);

    it('treats a reviewed target deleted elsewhere as complete without decrementing counts twice', async () => {
      const { userId, web } = await seed();
      const ref = await preview(
        userId,
        libraryChangeRequestSchema.parse({
          deletes: [{ itemType: 'matchQuiz', id: 'delete-me' }],
        }),
      );
      await libraryCollections.matchQuiz(userId).doc('delete-me').delete();
      await web.update({ matchQuizCount: 0 });
      await approveAgentLibraryChanges(userId, { threadId, proposalId });
      await runAgentLibraryChanges(userId, threadId, proposalId);
      expect((await ref.get()).get('status')).toBe('completed');
      expect((await web.get()).get('matchQuizCount')).toBe(0);
    });

    it('persists a grouped historical deletion preview and resumes it after repeated preparation', async () => {
      const { userId } = await seed();
      const message = FirestorePaths.agentThreadMessages(userId, threadId).doc(
        'assistant-historical',
      );
      await message.set({
        proposedDeletes: [
          { targetType: 'document', targetId: 'react', label: 'React' },
          { targetType: 'quiz', targetId: 'quiz', label: 'Quiz' },
        ],
      });
      const input = {
        threadId,
        messageId: message.id,
        targetType: 'document' as const,
        targetId: 'react',
      };
      const first = await prepareAgentDelete(userId, input);
      expect(first.proposalId).toBeTruthy();
      expect((await message.get()).get('libraryProposalId')).toBe(
        first.proposalId,
      );
      expect(await prepareAgentDelete(userId, input)).toEqual(first);
      const ref = libraryProposalRef(
        userId,
        threadId,
        first.proposalId ?? 'missing',
      );
      expect((await ref.get()).get('entries')).toHaveLength(2);
      await FirestorePaths.agentThread(userId, threadId).set(
        { scope: 'directory' },
        { merge: true },
      );
      await approveAgentLibraryChanges(userId, {
        threadId,
        proposalId: first.proposalId ?? 'missing',
      });
      expect((await ref.get()).get('status')).toBe('applying');
      await expect(prepareAgentDelete('other-user', input)).rejects.toThrow(
        'not found',
      );
    });

    it('finds a document with a generic title by its indexed text', async () => {
      const { userId } = await seed();
      await FirestorePaths.documents(userId)
        .parent.collection('searchRecords')
        .doc('document_react')
        .set({
          itemType: 'document',
          sourceId: 'react',
          directoryId: 'inbox',
          title: 'Frontend rendering',
          text: 'Using React for rendering the components.',
          deleted: false,
          schemaVersion: 2,
          contentHash: 'content',
        });

      expect(
        await findLibraryDocuments(userId, 'React', ['useState']),
      ).toMatchObject({
        matches: [{ id: 'react', folder: '/Inbox' }],
        incomplete: false,
      });
    }, 20_000);

    it.skipIf(!process.env.AGENT_APPROVAL_FUNCTIONS_TEST)(
      'applies through the callable and streams completion to a second signed-in client',
      async () => {
        const userId = randomUUID();
        await Promise.all([
          FirestorePaths.directory(userId, 'inbox').set({
            name: 'Inbox',
            path: '/Inbox',
            parentId: null,
            quizCount: 1,
          }),
          FirestorePaths.directory(userId, 'web').set({
            name: 'Web',
            path: '/Web',
            parentId: null,
            matchQuizCount: 1,
          }),
          FirestorePaths.quiz(userId, 'quiz').set({
            title: 'React quiz',
            directoryId: 'inbox',
          }),
          FirestorePaths.matchQuiz(userId, 'delete-me').set({
            title: 'Old quiz',
            directoryId: 'web',
          }),
          FirestorePaths.agentThread(userId, threadId).set({
            scope: 'workspace',
          }),
        ]);
        await preview(
          userId,
          libraryChangeRequestSchema.parse({
            moves: [{ itemType: 'quiz', id: 'quiz', destinationId: 'web' }],
            deletes: [{ itemType: 'matchQuiz', id: 'delete-me' }],
          }),
        );
        const email = `${userId}@example.test`;
        const password = randomUUID();
        await getAdminAuth().createUser({
          uid: userId,
          email,
          emailVerified: true,
          password,
        });

        const clients = ['approver', 'observer'].map((role) => {
          const client = initializeClient(
            { projectId, apiKey: 'demo-key' },
            `${role}-${userId}`,
          );
          connectAuthEmulator(getAuth(client), 'http://127.0.0.1:9099', {
            disableWarnings: true,
          });
          connectFunctionsEmulator(
            getFunctions(client, 'asia-east1'),
            '127.0.0.1',
            5001,
          );
          connectFirestoreEmulator(getFirestore(client), '127.0.0.1', 8080);
          return client;
        });
        const [approver, observer] = clients;
        let unsubscribe: (() => void) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.all(
            clients.map((client) =>
              signInWithEmailAndPassword(getAuth(client), email, password),
            ),
          );
          const path = `users/${userId}/agentThreads/${threadId}/libraryProposals/${proposalId}`;
          const completed = new Promise<void>((resolve, reject) => {
            timer = setTimeout(
              () =>
                reject(new Error('Approval did not reach a terminal status.')),
              30_000,
            );
            unsubscribe = onSnapshot(
              doc(getFirestore(observer), path),
              (snapshot) => {
                if (snapshot.get('status') === 'completed') resolve();
                if (snapshot.get('status') === 'failed')
                  reject(new Error(String(snapshot.get('error'))));
              },
              reject,
            );
          });
          const approve = httpsCallable(
            getFunctions(approver, 'asia-east1'),
            'approveAgentLibraryChanges',
          );
          await Promise.all([approve({ threadId, proposalId }), completed]);
          expect(
            (await FirestorePaths.quiz(userId, 'quiz').get()).get(
              'directoryId',
            ),
          ).toBe('web');
          expect(
            (await FirestorePaths.matchQuiz(userId, 'delete-me').get()).exists,
          ).toBe(false);
        } finally {
          clearTimeout(timer);
          unsubscribe?.();
          await Promise.all(clients.map((client) => deleteClient(client)));
        }
      },
      45_000,
    );
  },
);

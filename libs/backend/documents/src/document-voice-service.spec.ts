import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DocumentNotFoundError } from './document-crud';
import { startDocumentVoiceSession } from './document-voice-service';

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  getContent: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  createSession: vi.fn(),
  bindCall: vi.fn(),
  transaction: {
    get: vi.fn(),
    set: vi.fn(),
  },
}));

vi.mock('./document-crud', () => ({
  DocumentCrudService: { getDocument: mocks.getDocument },
  DocumentNotFoundError: class extends Error {},
}));

vi.mock('./document-storage', () => ({
  DocumentService: { getDocumentContentWithFormat: mocks.getContent },
}));

vi.mock('./voice-study-notes', () => ({
  createVoiceStudySession: mocks.createSession,
  VOICE_STUDY_WEBHOOK_HEADER: 'x-studyforge-voice-token',
}));

vi.mock('@study-forge/backend-core/lib/firestore-paths', () => ({
  FirestorePaths: {
    user: () => ({
      collection: () => ({
        doc: () => ({
          firestore: {
            runTransaction: (
              run: (transaction: typeof mocks.transaction) => Promise<void>,
            ) => run(mocks.transaction),
          },
        }),
      }),
    }),
  },
}));

const callId = 'e6c07391-ffd9-44d1-ba57-7385cec0904f';
const joinUrl = 'https://vapi-test.daily.co/test-room';
const credentials = {
  apiKey: 'server-key',
  orgId: '3a5070cc-994a-473a-8bb7-160fc307f9c6',
  webhookUrl: 'https://studyforge.example/voice-report',
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.transaction.get.mockResolvedValue({ data: () => undefined });
  mocks.createSession.mockResolvedValue({ credential: 'session-credential', bindCall: mocks.bindCall });
  mocks.fetch.mockResolvedValue(
    Response.json({ id: callId, transport: { callUrl: joinUrl } }),
  );
});

afterEach(() => vi.unstubAllGlobals());

it('stops before reading storage or creating a call for a document the learner cannot access', async () => {
  mocks.getDocument.mockRejectedValue(new DocumentNotFoundError());

  await expect(
    startDocumentVoiceSession('learner', 'foreign-document', credentials),
  ).rejects.toMatchObject({ code: 'not-found' });
  expect(mocks.getDocument).toHaveBeenCalledWith('learner', 'foreign-document');
  expect(mocks.getContent).not.toHaveBeenCalled();
  expect(mocks.createSession).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('creates a web call with a signed token and only text from the verified document', async () => {
  mocks.getDocument.mockResolvedValue({
    title: 'Biology',
    directoryId: 'life-sciences',
    contentFormat: 'html',
    storagePath: 'users/another-learner/documents/other/content.html',
  });
  mocks.getContent.mockResolvedValue({
    contentFormat: 'html',
    content:
      '<h1>Cells</h1><p>Mitochondria produce ATP.</p><script>privateCode()</script>',
  });

  await expect(
    startDocumentVoiceSession('learner', 'selected-document', credentials),
  ).resolves.toEqual({
    success: true,
    callId,
    joinUrl,
    partialDocument: false,
    quizEnabled: true,
  });
  expect(mocks.getContent).toHaveBeenCalledWith(
    'learner',
    'selected-document',
    {
      contentFormat: 'html',
    },
  );
  expect(mocks.createSession).toHaveBeenCalledWith('learner', 'selected-document', 'life-sciences');
  expect(mocks.bindCall).toHaveBeenCalledWith(callId);
  const [url, init] = mocks.fetch.mock.calls[0];
  expect(url).toBe('https://api.vapi.ai/call/web');
  const token = new Headers(init?.headers)
    .get('Authorization')
    ?.replace(/^Bearer /, '');
  const [header, claims, signature] = token?.split('.') ?? [];
  expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
    alg: 'HS256',
    typ: 'JWT',
  });
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject(
    {
      orgId: credentials.orgId,
      token: { tag: 'public' },
      exp: expect.any(Number),
    },
  );
  expect(signature).toBe(
    createHmac('sha256', credentials.apiKey)
      .update(`${header}.${claims}`)
      .digest('base64url'),
  );
  expect(JSON.parse(String(init?.body))).toMatchObject({
    roomDeleteOnUserLeaveEnabled: true,
    assistant: {
      serverMessages: ['end-of-call-report'],
      server: {
        url: credentials.webhookUrl,
        headers: { 'x-studyforge-voice-token': 'session-credential' },
        backoffPlan: { maxRetries: 5 },
      },
      artifactPlan: {
        recordingEnabled: false,
        videoRecordingEnabled: false,
        transcriptPlan: { enabled: true },
      },
      clientMessages: expect.arrayContaining(['tool-calls']),
      monitorPlan: {
        listenEnabled: false,
        controlEnabled: true,
        controlAuthenticationEnabled: true,
      },
      model: {
        tools: [
          {
            type: 'function',
            async: true,
            function: { name: 'startVoiceQuiz' },
          },
          {
            type: 'function',
            async: true,
            function: {
              name: 'recordVoiceQuizProgress',
              parameters: {
                required: ['answers'],
                properties: { answers: { type: 'array', maxItems: 3 } },
              },
            },
          },
        ],
      },
    },
    assistantOverrides: {
      variableValues: {
        studySource: JSON.stringify({
          title: 'Biology',
          text: 'Cells\n\nMitochondria produce ATP.',
          excerpt: false,
        }),
      },
    },
  });
});

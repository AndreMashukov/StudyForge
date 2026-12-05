import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenerationJob } from '../generation-jobs';
import { SlideDeckGenerationProcessor } from './slide-deck';

const mocks = vi.hoisted(() => ({
  readPayload: vi.fn(),
  readUpload: vi.fn(),
  outline: vi.fn(),
  generateImageBrief: vi.fn(),
  saveImage: vi.fn(),
  persist: vi.fn(),
  reserveUsage: vi.fn(),
}));

vi.mock('firebase-admin', () => {
  const firestore = {
    collection: () => firestore,
    doc: () => firestore,
    id: 'slide',
    get: async () => ({
      exists: true,
      data: () => ({ generationStatus: 'pending' }),
    }),
  };
  return {
    firestore: () => firestore,
    storage: () => ({
      bucket: () => ({
        file: () => ({
          save: mocks.saveImage,
          getMetadata: async () => [{ size: '1' }],
        }),
      }),
    }),
  };
});
vi.mock('@study-forge/backend-documents/document-crud', () => ({
  DocumentCrudService: {
    getDocumentWithContent: async () => ({
      title: 'Source',
      content: 'Example',
    }),
  },
}));
vi.mock('@study-forge/backend-artifacts/artifact-generation-records', () => ({
  completePendingSlideDeck: mocks.persist,
}));
vi.mock('@study-forge/backend-directories/rule-resolution', () => ({
  isRuleResolutionMode: () => true,
  resolveEffectiveRules: async () => ({ ruleIds: [] }),
}));
vi.mock('@study-forge/backend-llm/llm', () => ({
  LlmGenerationService: {
    generateSlideDeckOutline: mocks.outline,
    generateSlideImageBrief: mocks.generateImageBrief,
  },
  resolveTextGenerationAudit: async () => ({
    generationModel: 'text',
    generationModelUsage: [],
  }),
}));
vi.mock('@study-forge/backend-llm/llm/prompt-builder', () => ({
  SlideDeckPromptBuilder: {},
}));
vi.mock('@study-forge/backend-core/services/usage-limits-service', () => ({
  adjustUserStorageUsage: vi.fn(),
  reserveUserStorageBytes: vi.fn(),
  releaseUserStorageReservation: vi.fn(),
  settleUserStorageReservation: vi.fn(),
  reserveUsageCredits: mocks.reserveUsage,
}));
vi.mock('../generation-job-payload-storage', () => ({
  GenerationJobPayloadStorage: {
    readJson: mocks.readPayload,
    delete: async () => undefined,
  },
}));
vi.mock('../mcp-generation-uploads', () => ({
  readGenerationUpload: mocks.readUpload,
}));

const job: GenerationJob = {
  id: 'job',
  userId: 'user',
  directoryId: 'directory',
  recordId: 'deck',
  kind: 'slideDeck',
  status: 'processing',
  payloadStoragePath: 'payload',
  attempts: 1,
  externalSubmission: true,
};

describe('queued slide decks with supplied images', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.outline.mockResolvedValue([
      { title: 'First', content: 'One' },
      { title: 'Second', content: 'Two' },
    ]);
    mocks.readUpload.mockImplementation(
      async (_user: string, _job: string, id: string) => ({
        buffer: Buffer.from(id),
        contentType: 'image/png',
      }),
    );
  });

  it('uses the upload order and skips image generation and image credits', async () => {
    mocks.readPayload.mockResolvedValue({
      documentIds: ['source'],
      imageUploadIds: ['B', 'A'],
    });

    await SlideDeckGenerationProcessor.process(job);

    expect(mocks.readUpload.mock.calls).toEqual([
      ['user', 'job', 'B'],
      ['user', 'job', 'A'],
    ]);
    expect(
      mocks.saveImage.mock.calls.map(([buffer]) => buffer.toString()),
    ).toEqual(['B', 'A']);
    expect(mocks.generateImageBrief).not.toHaveBeenCalled();
    expect(mocks.reserveUsage).not.toHaveBeenCalled();
    expect(mocks.persist).toHaveBeenCalledWith(
      'user',
      'deck',
      expect.objectContaining({
        slides: [
          expect.objectContaining({
            title: 'First',
            imageStoragePath: expect.stringContaining('slide-0.png'),
          }),
          expect.objectContaining({
            title: 'Second',
            imageStoragePath: expect.stringContaining('slide-1.png'),
          }),
        ],
        generationModel: 'text',
      }),
    );
  });

  it('rejects a mismatched image count before writing slide images', async () => {
    mocks.readPayload.mockResolvedValue({
      documentIds: ['source'],
      imageUploadIds: ['A'],
    });

    await expect(SlideDeckGenerationProcessor.process(job)).rejects.toThrow(
      'Generated 2 slides, but received 1 images',
    );
    expect(mocks.readUpload).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});

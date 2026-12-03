import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IDocumentFromScreenshotJobPayload } from '@shared-types';
import type { GenerationJob } from '@study-forge/backend-generation/generation-jobs';

const mocks = vi.hoisted(() => ({
  resolveRoute: vi.fn(),
  resolveRules: vi.fn(),
  generate: vi.fn(),
  review: vi.fn(),
  refine: vi.fn(),
  complete: vi.fn(),
}));

vi.mock('firebase-functions/v2', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../document-crud', () => ({
  DocumentCrudService: { completePendingDocument: mocks.complete },
}));

vi.mock('@study-forge/backend-llm/llm', () => ({
  LlmGenerationRouteResolver: { resolve: mocks.resolveRoute },
  LlmGenerationService: {
    generateDocumentFromScreenshot: mocks.generate,
    evaluateScreenshotRuleCompliance: mocks.review,
    refineScreenshotDocumentForRules: mocks.refine,
  },
  formatGenerationModelLabel: () => 'Together: screenshot-model',
  toGenerationModelUsage: () => ({
    kind: 'documentFromScreenshot',
    role: 'generation',
  }),
}));

vi.mock('@study-forge/backend-directories/rule-resolution', () => ({
  resolveEffectiveRules: mocks.resolveRules,
  isRuleResolutionMode: vi.fn(),
}));

import { runScreenshotDocumentAgentPipeline } from './screenshot-document-agent-runner';

const job: GenerationJob = {
  id: 'job-1',
  kind: 'documentFromScreenshot',
  status: 'processing',
  userId: 'user-1',
  directoryId: 'dir-1',
  recordId: 'doc-1',
  payloadStoragePath: 'payload.json',
  attempts: 1,
};
const payload: IDocumentFromScreenshotJobPayload = {
  imageBase64: 'screenshot',
  directoryId: 'dir-1',
};
const resolution = {
  kind: 'documentFromScreenshot',
  workflow: 'agentic',
  modality: 'vision',
  route: {
    model: 'screenshot-model',
    providerType: 'together',
    connectionId: 'connection-1',
  },
  llmSetupId: 'setup-1',
  userGroupId: 'group-1',
};
const draft = '<p>雲南米線</p>';
const transformed =
  '<p>[云南] (Yún nán, Yunnan)[米线] (mǐ xiàn, rice noodles)</p>';
const rulesText = 'Annotate every Chinese word with pinyin and English.';
const truncatedReview = new Error(
  'output truncated after reasoning (maxOutputTokens=1024)',
);

describe('screenshot document rule enforcement', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.resolveRoute.mockResolvedValue(resolution);
    mocks.resolveRules.mockResolvedValue({
      text: rulesText,
      ruleIds: ['mandarin-transform'],
    });
    mocks.generate.mockResolvedValue(draft);
    mocks.review.mockResolvedValue({ passed: true });
    mocks.refine.mockResolvedValue(transformed);
  });

  it('rewrites using inherited rules when the review exhausts its reasoning budget', async () => {
    mocks.review.mockRejectedValue(truncatedReview);

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.resolveRules).toHaveBeenCalledWith(
      expect.objectContaining({
        directoryId: 'dir-1',
        operation: 'prompt',
        mode: 'inherit',
      }),
    );
    expect(mocks.refine).toHaveBeenCalledWith(
      resolution,
      draft,
      rulesText,
      expect.stringContaining('Apply every Domain Rule'),
      undefined,
    );
    expect(mocks.complete).toHaveBeenCalledWith(
      'user-1',
      'doc-1',
      transformed,
      expect.objectContaining({
        appliedRuleIds: ['mandarin-transform'],
        generationDiagnostics: expect.objectContaining({
          criticCycles: 1,
          repairCount: 1,
          modelUsage: [
            expect.objectContaining({ role: 'generator' }),
            expect.objectContaining({ role: 'critic' }),
            expect.objectContaining({ role: 'refiner' }),
          ],
        }),
      }),
    );
  });

  it('rewrites a draft that fails the rule check', async () => {
    mocks.review.mockResolvedValue({
      passed: false,
      summary: 'Missing pinyin',
    });

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.refine).toHaveBeenCalledWith(
      resolution,
      draft,
      rulesText,
      'Missing pinyin',
      undefined,
    );
    expect(mocks.complete).toHaveBeenCalledWith(
      'user-1',
      'doc-1',
      transformed,
      expect.anything(),
    );
  });

  it('keeps a draft that passes the rule check without a rewrite', async () => {
    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.refine).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledWith(
      'user-1',
      'doc-1',
      draft,
      expect.anything(),
    );
  });

  it('does not add a rule check or rewrite when no rules apply', async () => {
    mocks.resolveRules.mockResolvedValue({ text: '', ruleIds: [] });

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.review).not.toHaveBeenCalled();
    expect(mocks.refine).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledWith(
      'user-1',
      'doc-1',
      draft,
      expect.anything(),
    );
  });

  it.each(['unavailable', 'failed'])(
    'does not complete a draft when the review %s and rewriting fails',
    async (review) => {
      if (review === 'unavailable') {
        mocks.review.mockRejectedValue(truncatedReview);
      } else {
        mocks.review.mockResolvedValue({ passed: false });
      }
      mocks.refine.mockRejectedValue(new Error('Provider timeout'));

      await expect(
        runScreenshotDocumentAgentPipeline(job, payload),
      ).rejects.toThrow(
        'Screenshot rule transformation failed: Provider timeout',
      );
      expect(mocks.complete).not.toHaveBeenCalled();
    },
  );

  it('does not complete an untransformed draft when rewriting returns empty content', async () => {
    mocks.review.mockRejectedValue(truncatedReview);
    mocks.refine.mockResolvedValue('  ');

    await expect(
      runScreenshotDocumentAgentPipeline(job, payload),
    ).rejects.toThrow('Rule refinement returned empty content');
    expect(mocks.complete).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IDocumentFromScreenshotJobPayload } from '@shared-types';
import type { GenerationJob } from '@study-forge/backend-generation/generation-jobs';

const mocks = vi.hoisted(() => ({
  resolveRoute: vi.fn(),
  resolveRules: vi.fn(),
  generate: vi.fn(),
  review: vi.fn(),
  refine: vi.fn(),
  generateText: vi.fn(),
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
    generateText: mocks.generateText,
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

  it('rewrites ruby output when the inline annotation rule applies', async () => {
    const inlineRules = [
      'Keep each annotation on the same line.',
      '```inline-annotation',
      '45岁 [sìshíwǔ suì - 45-year-old] 男子 [nánzǐ - man]',
      '```',
    ].join('\n');
    const rubyDraft = '<p><ruby>男子<rt>nánzǐ</rt></ruby></p>';
    const inlineDraft = '<p>男子 [nánzǐ - man]</p>';
    mocks.resolveRules.mockResolvedValue({
      text: inlineRules,
      ruleIds: ['mandarin-transform'],
    });
    mocks.generate.mockResolvedValue(rubyDraft);
    mocks.review.mockResolvedValue({ passed: true });
    mocks.refine.mockResolvedValue(inlineDraft);

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.refine).toHaveBeenCalledWith(
      resolution,
      rubyDraft,
      inlineRules,
      expect.stringContaining('ruby'),
      undefined,
    );
    expect(mocks.complete).toHaveBeenCalledWith(
      'user-1',
      'doc-1',
      inlineDraft,
      expect.anything(),
    );
  });

  it('completes an annotated draft containing unlabelled code with Chinese comments', async () => {
    const inlineRules = [
      '```inline-annotation',
      '男子 [nánzǐ - man]',
      '```',
    ].join('\n');
    const codeDraft = '<p>函式 [hán shì - function]</p><pre><code>nonlocal found # 新增的</code></pre>';
    mocks.resolveRules.mockResolvedValue({ text: inlineRules, ruleIds: ['mandarin-transform'] });
    mocks.generate.mockResolvedValue(codeDraft);
    mocks.review.mockResolvedValue({ passed: true });

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.refine).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledWith('user-1', 'doc-1', codeDraft, expect.anything());
  });

  it('completes a document whose closing poem uses the separately requested pinyin layout', async () => {
    const poemRules = [
      '```inline-annotation',
      '男子 [nánzǐ - man]',
      '```',
      'Append a Traditional Chinese closing poem with separate Chinese, pinyin, and English lines.',
    ].join('\n');
    const poemDraft = '<p>函式 [hán shì - function]</p><h2>結語詩 [jié yǔ shī - Closing Poem]</h2><p>春風吹柳<br>Chūn fēng chuī liǔ<br>Spring breeze brushes the willow.</p>';
    mocks.resolveRules.mockResolvedValue({ text: poemRules, ruleIds: ['mandarin-transform', 'poem'] });
    mocks.generate.mockResolvedValue(poemDraft);
    mocks.review.mockResolvedValue({ passed: true });

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.refine).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledWith('user-1', 'doc-1', poemDraft, expect.anything());
  });

  it('repairs remaining annotation failures using the latest draft and findings', async () => {
    const inlineRules = [
      '```inline-annotation',
      '男子 [nánzǐ - man]',
      '```',
    ].join('\n');
    const original = '<p>“的”字结构 [de zì jié gòu - de-structure]</p><p>把</p><p>閉包尋蹤<br>bì bāo xún zōng<br>Tracing closures</p>';
    const partial = '<p>“的”字结构 [de zì jié gòu - de-structure]</p><p>把 [bǎ - disposal marker]</p><p>閉包尋蹤<br>bì bāo xún zōng<br>Tracing closures</p>';
    const repaired = '<p>“的”字结构 [de zì jié gòu - de-structure]</p><p>把 [bǎ - disposal marker]</p><p>閉包尋蹤 [bì bāo xún zōng - tracing closures]</p>';
    mocks.resolveRules.mockResolvedValue({ text: inlineRules, ruleIds: ['mandarin-transform'] });
    mocks.generate.mockResolvedValue(original);
    mocks.review.mockResolvedValue({ passed: false, summary: 'Missing annotations' });
    mocks.refine.mockResolvedValueOnce(original).mockResolvedValueOnce(partial).mockResolvedValueOnce(repaired);

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.refine).toHaveBeenCalledTimes(3);
    expect(mocks.refine).toHaveBeenNthCalledWith(3, resolution, partial, inlineRules, expect.stringContaining('Missing: 閉包尋蹤'), undefined);
    expect(mocks.refine.mock.calls[2][3]).not.toContain('Missing: 把');
    expect(mocks.complete).toHaveBeenCalledWith('user-1', 'doc-1', repaired, expect.objectContaining({
      generationDiagnostics: expect.objectContaining({ repairCount: 3 }),
    }));
  });

  it('does not save a draft that still stacks pinyin after rewriting', async () => {
    const inlineRules = [
      '```inline-annotation',
      '男子 [nánzǐ - man]',
      '```',
    ].join('\n');
    mocks.resolveRules.mockResolvedValue({
      text: inlineRules,
      ruleIds: ['mandarin-transform'],
    });
    mocks.generate.mockResolvedValue('<p>nánzǐ<br>男子</p>');
    mocks.review.mockResolvedValue({ passed: true });
    mocks.refine.mockResolvedValue('<p><ruby>男子<rt>nánzǐ</rt></ruby></p>');

    await expect(runScreenshotDocumentAgentPipeline(job, payload)).rejects.toThrow(
      'Screenshot inline annotation check failed',
    );
    expect(mocks.refine).toHaveBeenCalledTimes(2);
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('repairs a single missed annotation locally after full refinements leave it unchanged', async () => {
    const inlineRules = '```inline-annotation\n男子 [nánzǐ - man]\n```';
    const longDraft = `<p>${'函式 [hán shì - function] '.repeat(12)}（helper class）中。這樣 [zhè yàng - this way]</p>`;
    mocks.resolveRules.mockResolvedValue({ text: inlineRules, ruleIds: ['mandarin-transform'] });
    mocks.generate.mockResolvedValue(longDraft);
    mocks.review.mockResolvedValue({ passed: true });
    mocks.refine.mockResolvedValue(longDraft);
    mocks.generateText.mockResolvedValue('{"annotations":[{"index":0,"pinyin":"zhōng","english":"inside"}]}');

    await runScreenshotDocumentAgentPipeline(job, payload);

    expect(mocks.generateText).toHaveBeenCalledExactlyOnceWith('user-1', 'documentFromScreenshot', expect.stringContaining('（helper class）中。'), expect.anything());
    expect(mocks.complete).toHaveBeenCalledWith(
      'user-1', 'doc-1', longDraft.replace('中。', '中 [zhōng - inside]。'),
      expect.objectContaining({ generationDiagnostics: expect.objectContaining({ repairCount: 3 }) }),
    );
  });

  it('does not complete a draft when a localized patch omits the missing annotation', async () => {
    const inlineRules = '```inline-annotation\n男子 [nánzǐ - man]\n```';
    const incompleteDraft = '<p>中</p>';
    mocks.resolveRules.mockResolvedValue({ text: inlineRules, ruleIds: ['mandarin-transform'] });
    mocks.generate.mockResolvedValue(incompleteDraft);
    mocks.refine.mockResolvedValue(incompleteDraft);
    mocks.generateText.mockResolvedValue('{"annotations":[]}');

    await expect(runScreenshotDocumentAgentPipeline(job, payload)).rejects.toThrow('Screenshot inline annotation check failed');
    expect(mocks.complete).not.toHaveBeenCalled();
  });
});

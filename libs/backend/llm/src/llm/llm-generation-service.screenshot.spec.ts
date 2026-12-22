import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSealedInlineAnnotationContractLines } from '@shared-types';
import type { GenerationRouteResolution } from './llm-generation-route-resolver';

const { generateExternalProviderTextMock } = vi.hoisted(() => ({
  generateExternalProviderTextMock: vi.fn(),
}));

vi.mock('firebase-functions', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('./llm-text-runner', () => ({
  generateExternalProviderText: generateExternalProviderTextMock,
  resolveTextRoute: vi.fn(),
}));

vi.mock('../gemini', async () => {
  const actual = await vi.importActual<typeof import('../gemini')>('../gemini');
  return {
    ...actual,
    GeminiService: { sanitizeDocumentResponse: (content: string) => content },
  };
});

vi.mock('@study-forge/backend-artifacts/flashcards/flashcard-chunked-generator', () => ({
  generateFlashcardsChunked: vi.fn(),
}));

vi.mock('@study-forge/backend-artifacts/diagram-quiz/diagram-quiz-chunked-generator', () => ({
  generateDiagramQuizChunked: vi.fn(),
}));

import { ScreenshotPromptBuilder } from '../gemini/prompt-builder';
import { LlmGenerationService } from './llm-generation-service';

const route: GenerationRouteResolution = {
  kind: 'documentFromScreenshot',
  workflow: 'agentic',
  modality: 'vision',
  route: {
    model: 'screenshot-model',
    providerType: 'together',
    connectionId: 'connection-1',
    fallbackUsed: false,
  },
  userGroupId: 'group-1',
  llmSetupId: 'setup-1',
};

const rules = [
  '```inline-annotation',
  '男子 [nánzǐ - man]',
  '```',
  'Append a Traditional Chinese poem with separate Chinese, pinyin, and English lines.',
].join('\n');
const draft = '<p>閉包尋蹤<br>bì bāo xún zōng<br>Tracing closures</p>';

describe('screenshot rule prompts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    rules,
    `${rules}\n## 結語詩 (Closing Poem)\n<poem line 1 in pinyin>\n<poem line 1 in English translation>`,
  ])('uses the same sealed inline annotation contract for generation, review, and refinement', async (appliedRules) => {
    generateExternalProviderTextMock
      .mockResolvedValueOnce('{"passed":false,"summary":"Separate pinyin line"}')
      .mockResolvedValueOnce('<p>閉包尋蹤 [bì bāo xún zōng - tracing closures]</p>');

    await LlmGenerationService.evaluateScreenshotRuleCompliance(route, draft, undefined, appliedRules);
    await LlmGenerationService.refineScreenshotDocumentForRules(route, draft, appliedRules, 'Separate pinyin line');

    const prompts = [
      ScreenshotPromptBuilder.buildDocumentPrompt({ rules: appliedRules }),
      generateExternalProviderTextMock.mock.calls[0][1],
      generateExternalProviderTextMock.mock.calls[1][1],
    ];
    for (const prompt of prompts) {
      for (const line of resolveSealedInlineAnnotationContractLines(appliedRules)) {
        expect(prompt).toContain(line);
      }
    }
    expect(prompts[2]).toContain('Preserve every already-correct annotation');
  });

  it('does not impose inline annotation on a standalone poem rule', async () => {
    const poemRule = 'Append a Traditional Chinese poem with separate Chinese, pinyin, and English lines.';
    generateExternalProviderTextMock
      .mockResolvedValueOnce('{"passed":true}')
      .mockResolvedValueOnce(draft);

    await LlmGenerationService.evaluateScreenshotRuleCompliance(route, draft, undefined, poemRule);
    await LlmGenerationService.refineScreenshotDocumentForRules(route, draft, poemRule);

    for (const call of generateExternalProviderTextMock.mock.calls) {
      expect(call[1]).not.toContain('SEALED INLINE ANNOTATION CONTRACT');
    }
  });
});

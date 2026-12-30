import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GraphRecursionError } from '@langchain/langgraph';
import type { IDocumentAgentJobPayload, IArtifactAgentDiagnostics } from '@shared-types';
import type { GenerationJob } from '@study-forge/backend-generation/generation-jobs';
import { ARTIFACT_PIPELINE_STATE_KEYS as KEYS } from '@study-forge/backend-artifacts/artifact-pipeline-state-keys';

const mocks = vi.hoisted(() => ({
  plan: vi.fn(),
  draft: vi.fn(),
  repair: vi.fn(),
  critique: vi.fn(),
  refine: vi.fn(),
  complete: vi.fn(),
  scratchPads: vi.fn(),
  rules: vi.fn(),
  flush: vi.fn(),
}));

vi.mock('firebase-functions/v2', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../document-crud', () => ({
  DocumentCrudService: { completePendingDocument: mocks.complete },
}));
vi.mock('../scratch-pad', () => ({ resolveScratchPadsForPromptCompletion: mocks.scratchPads }));
vi.mock('@study-forge/backend-directories/rule-resolution', () => ({
  resolveEffectiveRules: mocks.rules,
  isRuleResolutionMode: () => false,
}));
vi.mock('@study-forge/backend-core/services/langsmith-tracing', () => ({
  buildLangGraphTraceConfig: () => ({}),
  flushLangSmithTraces: mocks.flush,
}));
vi.mock('@study-forge/backend-llm/llm', () => ({
  formatGenerationModelLabel: () => 'Gemini: gemini',
}));
vi.mock('./document-agent-llm', async () => {
  const { formatValidationFindings } = await import('../document-html/types');
  return {
    planDocumentHtml: mocks.plan,
    draftDocumentHtml: mocks.draft,
    repairDocumentHtml: mocks.repair,
    critiqueRulesAdherence: mocks.critique,
    refineDocumentHtml: mocks.refine,
    formatValidationErrorsForRepair: formatValidationFindings,
  };
});

import { runDocumentAgentPipeline } from './document-agent-runner';
import { DocumentAgentPipelineFailedError } from './document-agent-errors';
import { documentAgentGraph, routeAfterValidation, routeAfterCritic, routeAfterRefinement } from './document-agent-graph';
import type { DocumentAgentState } from './document-agent-state';
import { buildDocumentAgentContext } from './document-agent-runner';
import { createValidationReport } from '../document-html/types';

const validHtml = '<h1>Generated Title</h1><p>Complete source material.</p>';
const invalidHtml = '<h1>Generated Title</h1><pre><code class="language-mermaid">flowchart TD\nA[bare/slash]</code></pre>';
const repairedHtml = '<h1>Generated Title</h1><pre><code class="language-mermaid">flowchart TD\nA["Code gates:&lt;br/&gt;rules in code"]</code></pre>';
const pastePayload: IDocumentAgentJobPayload = { sourceKind: 'paste', sourceText: 'Complete source material.', title: 'Pasted text' };
const promptPayload: IDocumentAgentJobPayload = { sourceKind: 'prompt', prompt: 'Explain the topic', title: 'Requested title' };

function job(id = 'job-1'): GenerationJob {
  return {
    id,
    kind: 'documentFromContent',
    status: 'processing',
    userId: 'user-1',
    directoryId: 'directory-1',
    recordId: `document-${id}`,
    payloadStoragePath: 'payload.json',
    attempts: 1,
  };
}

describe('document LangGraph pipeline', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.plan.mockResolvedValue({ outline: ['Introduction'], ruleChecklist: [] });
    mocks.draft.mockImplementation(async (_user, _prompt, _rules, _files, _plan, diagnostics: IArtifactAgentDiagnostics) => {
      diagnostics.generatorAttempts += 1;
      diagnostics.modelUsage.push({ role: 'generator', capability: 'sourceDocumentEnhancement', model: 'gemini-pro-latest' });
      return validHtml;
    });
    mocks.repair.mockResolvedValue(repairedHtml);
    mocks.critique.mockImplementation(async (_user, _prompt, _rules, _html, diagnostics: IArtifactAgentDiagnostics) => {
      diagnostics.criticCycles += 1;
      return { passed: true, findings: '' };
    });
    mocks.refine.mockResolvedValue({ htmlFragment: validHtml, skipped: false });
    mocks.rules.mockResolvedValue({ text: 'Use semantic HTML.', ruleIds: ['rule-1'] });
    mocks.scratchPads.mockResolvedValue([]);
  });

  it.each(['paste', 'upload', 'url'] as const)('ingests %s without planning or semantic critique', async (sourceKind) => {
    await runDocumentAgentPipeline(job(), { ...pastePayload, sourceKind });

    expect(mocks.plan).not.toHaveBeenCalled();
    expect(mocks.rules).not.toHaveBeenCalled();
    expect(mocks.critique).not.toHaveBeenCalled();
    expect(mocks.repair).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(mocks.complete).toHaveBeenCalledWith('user-1', 'document-job-1', expect.stringContaining(validHtml), expect.objectContaining({
      title: sourceKind === 'paste' ? 'Generated Title' : 'Pasted text',
      contentFormat: 'html',
      generationModel: 'gemini-pro-latest',
      generationDiagnostics: expect.objectContaining({
        orchestrationMode: 'langgraph-runner',
        generatorAttempts: 1,
        artifactDetails: { repairCount: 0, criticCycles: 0 },
      }),
    }));
    expect(mocks.flush).toHaveBeenCalledOnce();
  });

  it('repairs an invalid source draft, validates the repaired Mermaid, and saves once', async () => {
    mocks.draft.mockResolvedValue(invalidHtml);
    await runDocumentAgentPipeline(job(), pastePayload);

    expect(mocks.repair).toHaveBeenCalledOnce();
    expect(mocks.repair.mock.calls[0][4]).toContain('MERMAID_INVALID_LABEL');
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(mocks.complete.mock.calls[0][2]).toContain('rules in code');
    expect(mocks.complete.mock.calls[0][3].generationDiagnostics.artifactDetails.repairCount).toBe(1);
  });

  it('fails the job after two unsuccessful repairs without persisting invalid content', async () => {
    mocks.draft.mockResolvedValue(invalidHtml);
    mocks.repair.mockResolvedValue(invalidHtml);
    await expect(runDocumentAgentPipeline(job(), pastePayload)).rejects.toThrow('MERMAID_INVALID_LABEL');
    expect(mocks.repair).toHaveBeenCalledTimes(2);
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('plans a prompt document and exits quality review as soon as the critic passes', async () => {
    await runDocumentAgentPipeline(job(), promptPayload);
    expect(mocks.plan).toHaveBeenCalledOnce();
    expect(mocks.critique).toHaveBeenCalledOnce();
    expect(mocks.refine).not.toHaveBeenCalled();
    expect(mocks.complete.mock.calls[0][3]).toMatchObject({
      title: 'Requested title',
      appliedRuleIds: ['rule-1'],
      generationDiagnostics: { artifactDetails: { repairCount: 0, criticCycles: 1 } },
    });
  });

  it('bounds semantic refinement to two iterations and persists once', async () => {
    mocks.critique.mockImplementation(async (_user, _prompt, _rules, _html, diagnostics: IArtifactAgentDiagnostics) => {
      diagnostics.criticCycles += 1;
      return { passed: false, findings: 'Improve clarity' };
    });
    await runDocumentAgentPipeline(job(), promptPayload);
    expect(mocks.critique).toHaveBeenCalledTimes(3);
    expect(mocks.refine).toHaveBeenCalledTimes(2);
    expect(mocks.complete).toHaveBeenCalledOnce();
  });

  it('repairs an invalid refinement before running the critic again', async () => {
    mocks.critique.mockResolvedValueOnce({ passed: false, findings: 'Improve clarity' })
      .mockResolvedValueOnce({ passed: true, findings: '' });
    mocks.refine.mockResolvedValue({ htmlFragment: invalidHtml, skipped: false });
    await runDocumentAgentPipeline(job(), promptPayload);
    expect(mocks.repair).toHaveBeenCalledOnce();
    expect(mocks.critique).toHaveBeenCalledTimes(2);
    expect(mocks.complete).toHaveBeenCalledOnce();
  });

  it('never persists a refinement that still fails validation after repair', async () => {
    mocks.critique.mockResolvedValue({ passed: false, findings: 'Improve clarity' });
    mocks.refine.mockResolvedValue({ htmlFragment: invalidHtml, skipped: false });
    mocks.repair.mockResolvedValue(invalidHtml);
    await expect(runDocumentAgentPipeline(job(), promptPayload)).rejects.toBeInstanceOf(DocumentAgentPipelineFailedError);
    expect(mocks.repair).toHaveBeenCalledTimes(2);
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('finalizes the valid draft immediately after a token-limited refinement is skipped', async () => {
    mocks.critique.mockResolvedValue({ passed: false, findings: 'Improve clarity' });
    const residual = { gateId: 'document-agent-refiner', severity: 'warning', message: 'refiner step skipped: Model response truncated (finish_reason=MAX_TOKENS)' };
    mocks.refine.mockImplementation(async (_user, _prompt, _rules, htmlFragment: string, _findings, diagnostics: IArtifactAgentDiagnostics) => {
      diagnostics.residuals.push({ ...residual, severity: 'warning' });
      return { htmlFragment, skipped: true };
    });

    await runDocumentAgentPipeline(job(), promptPayload);

    expect(mocks.critique).toHaveBeenCalledOnce();
    expect(mocks.refine).toHaveBeenCalledOnce();
    expect(mocks.repair).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledOnce();
    expect(mocks.complete.mock.calls[0][2]).toContain(validHtml);
    expect(mocks.complete.mock.calls[0][3].generationDiagnostics.residuals).toEqual([residual]);
  });

  it('propagates generation errors to the job worker without saving a draft', async () => {
    const error = new Error('Model response truncated (finish_reason=MAX_TOKENS)');
    mocks.draft.mockRejectedValue(error);
    await expect(runDocumentAgentPipeline(job(), pastePayload)).rejects.toThrow(error.message);
    expect(mocks.repair).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it('keeps concurrent document runs isolated', async () => {
    await Promise.all([
      runDocumentAgentPipeline(job('one'), pastePayload),
      runDocumentAgentPipeline(job('two'), promptPayload),
    ]);
    expect(mocks.complete).toHaveBeenCalledTimes(2);
    expect(mocks.complete).toHaveBeenCalledWith('user-1', 'document-one', expect.any(String), expect.objectContaining({ title: 'Generated Title' }));
    expect(mocks.complete).toHaveBeenCalledWith('user-1', 'document-two', expect.any(String), expect.objectContaining({ title: 'Requested title' }));
  });

  it('maps a graph recursion error to the document pipeline failure type', async () => {
    const invoke = vi.spyOn(documentAgentGraph, 'invoke').mockRejectedValueOnce(new GraphRecursionError('limit'));
    try {
      await expect(runDocumentAgentPipeline(job(), pastePayload)).rejects.toBeInstanceOf(DocumentAgentPipelineFailedError);
    } finally {
      invoke.mockRestore();
    }
  });
});

describe('document graph routes', () => {
  function state(): DocumentAgentState {
    return {
      [KEYS.context]: buildDocumentAgentContext(job(), promptPayload, 'Use semantic HTML.', ['rule-1']),
      [KEYS.diagnostics]: {
        artifactKind: 'documentFromPrompt', agentDefinitionVersion: 'test',
        generatorAttempts: 1, repairCount: 0, criticCycles: 0, modelUsage: [], residuals: [],
      },
      [KEYS.draft]: validHtml,
      [KEYS.generationModel]: undefined,
      [KEYS.criticResult]: undefined,
      [KEYS.outcome]: undefined,
      [KEYS.failureMessage]: undefined,
      documentPlan: undefined,
      validationReport: createValidationReport([{ severity: 'warning', code: 'TEST_WARNING', category: 'html', message: 'Cosmetic issue' }]),
      repairCount: 0,
      refinementCount: 0,
      refinementSkipped: false,
    };
  }

  it('allows warnings through to the critic and stops at a failed outcome', () => {
    expect(routeAfterValidation(state())).toBe('critic');
    expect(routeAfterValidation({ ...state(), [KEYS.outcome]: 'failed' })).toBe('finalize');
    expect(routeAfterCritic({ ...state(), [KEYS.outcome]: 'failed' })).toBe('finalize');
  });

  it('routes a skipped refinement directly to finalization', () => {
    expect(routeAfterRefinement(state())).toBe('validate');
    expect(routeAfterRefinement({ ...state(), refinementSkipped: true })).toBe('finalize');
  });
});

import { logger } from 'firebase-functions/v2';
import { resolvePromptDiagramPromptOptions } from '@shared-types';
import { ARTIFACT_PIPELINE_STATE_KEYS as KEYS } from '@study-forge/backend-artifacts/artifact-pipeline-state-keys';
import { formatGenerationModelLabel } from '@study-forge/backend-llm/llm';
import { DocumentCrudService } from '../document-crud';
import {
  extractDocumentTitle,
  normalizeGeneratedHtml,
  normalizeGeneratedHtmlFragment,
  validateDocumentHtml,
  wrapHtmlDocument,
} from '../document-html';
import { resolveScratchPadsForPromptCompletion } from '../scratch-pad';
import {
  critiqueRulesAdherence,
  draftDocumentHtml,
  formatValidationErrorsForRepair,
  planDocumentHtml,
  refineDocumentHtml,
  repairDocumentHtml,
} from './document-agent-llm';
import type { DocumentAgentState } from './document-agent-state';

type DocumentNode = (state: DocumentAgentState) => Promise<Partial<DocumentAgentState>>;

export function logDocumentNode(name: string, node: DocumentNode): DocumentNode {
  return async (state) => {
    const context = state[KEYS.context];
    const startedAt = Date.now();
    const metadata = {
      jobId: context.jobId,
      documentId: context.documentId,
      artifactKind: state[KEYS.diagnostics].artifactKind,
      node: name,
      repairCount: state.repairCount,
      refinementCount: state.refinementCount,
    };
    logger.info('Document graph node entered', { ...metadata, event: 'node_enter' });
    try {
      const result = await node(state);
      logger.info('Document graph node exited', {
        ...metadata,
        event: 'node_exit',
        status: result[KEYS.outcome] === 'failed' ? 'error' : 'ok',
        durationMs: Date.now() - startedAt,
      });
      return result;
    } catch (error) {
      logger.warn('Document graph node failed', {
        ...metadata,
        event: 'node_exit',
        status: 'error',
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw error;
    }
  };
}

export async function planNode(state: DocumentAgentState): Promise<Partial<DocumentAgentState>> {
  const context = state[KEYS.context];
  const diagnostics = structuredClone(state[KEYS.diagnostics]);
  const plan = await planDocumentHtml(context.userId, context.userPrompt, context.rules, diagnostics);
  return { documentPlan: plan, [KEYS.diagnostics]: diagnostics };
}

export async function generateNode(state: DocumentAgentState): Promise<Partial<DocumentAgentState>> {
  const context = state[KEYS.context];
  const diagnostics = structuredClone(state[KEYS.diagnostics]);
  const html = normalizeGeneratedHtmlFragment(await draftDocumentHtml(
    context.userId,
    context.userPrompt,
    context.rulesText,
    context.files,
    state.documentPlan,
    diagnostics,
    {
      isIngest: context.isIngest,
      ...resolvePromptDiagramPromptOptions(context.payload),
    },
  ));
  const generationModel = [...diagnostics.modelUsage]
    .reverse()
    .find((entry) => entry.role === 'generator' && entry.model)?.model;

  return {
    [KEYS.draft]: html,
    [KEYS.diagnostics]: diagnostics,
    [KEYS.generationModel]: generationModel,
  };
}

export async function validateNode(state: DocumentAgentState): Promise<Partial<DocumentAgentState>> {
  const context = state[KEYS.context];
  return {
    validationReport: await validateDocumentHtml(state[KEYS.draft], {
      rules: context.rules,
      skipMathGate: context.isIngest,
    }),
  };
}

export async function repairNode(state: DocumentAgentState): Promise<Partial<DocumentAgentState>> {
  const context = state[KEYS.context];
  const diagnostics = structuredClone(state[KEYS.diagnostics]);
  const report = state.validationReport;
  if (!report || report.passed) return {};

  const html = normalizeGeneratedHtmlFragment(await repairDocumentHtml(
    context.userId,
    context.userPrompt,
    context.rulesText,
    state[KEYS.draft],
    formatValidationErrorsForRepair(report.findings),
    state.documentPlan,
    diagnostics,
    {
      isIngest: context.isIngest,
      ...resolvePromptDiagramPromptOptions(context.payload),
    },
  ));
  return {
    [KEYS.draft]: html,
    [KEYS.diagnostics]: diagnostics,
    repairCount: state.repairCount + 1,
  };
}

export async function criticNode(state: DocumentAgentState): Promise<Partial<DocumentAgentState>> {
  const context = state[KEYS.context];
  const diagnostics = structuredClone(state[KEYS.diagnostics]);
  const critic = await critiqueRulesAdherence(
    context.userId,
    context.userPrompt,
    context.rules,
    state[KEYS.draft],
    diagnostics,
  );
  return { [KEYS.criticResult]: critic, [KEYS.diagnostics]: diagnostics };
}

export async function refineNode(state: DocumentAgentState): Promise<Partial<DocumentAgentState>> {
  const context = state[KEYS.context];
  const diagnostics = structuredClone(state[KEYS.diagnostics]);
  const findings = state[KEYS.criticResult]?.findings;
  if (!findings?.trim()) return { refinementSkipped: true };

  const refinement = await refineDocumentHtml(
    context.userId,
    context.userPrompt,
    context.rulesText,
    state[KEYS.draft],
    findings,
    diagnostics,
  );
  return {
    ...(refinement.skipped
      ? {}
      : { [KEYS.draft]: normalizeGeneratedHtmlFragment(refinement.htmlFragment) }),
    [KEYS.diagnostics]: diagnostics,
    refinementCount: state.refinementCount + 1,
    refinementSkipped: refinement.skipped,
  };
}

export async function finalizeNode(state: DocumentAgentState): Promise<Partial<DocumentAgentState>> {
  if (state[KEYS.outcome] === 'failed') return {};

  const context = state[KEYS.context];
  const diagnostics = state[KEYS.diagnostics];
  const htmlFragment = normalizeGeneratedHtml(state[KEYS.draft]);
  const report = await validateDocumentHtml(htmlFragment, {
    rules: context.rules,
    skipMathGate: context.isIngest,
  });
  if (!report.passed) {
    return {
      [KEYS.outcome]: 'failed',
      [KEYS.failureMessage]: formatValidationErrorsForRepair(report.findings) || 'Document validation failed',
    };
  }

  const htmlTitle = extractDocumentTitle(htmlFragment, 'html');
  const title = (context.preferHtmlTitle
    ? htmlTitle || context.titleHint?.trim()
    : context.titleHint?.trim() || htmlTitle) || 'Generated Document';
  const wrappedHtml = wrapHtmlDocument(htmlFragment, title);
  const generationModelLabel = state[KEYS.generationModel] || formatGenerationModelLabel({
    providerType: 'gemini',
    model: 'gemini',
  });
  const scratchPads = await resolveScratchPadsForPromptCompletion({
    userId: context.userId,
    htmlFragment,
    generationKind: 'documentFromPrompt',
    payload: context.payload,
    rulesText: context.rulesText,
  });

  await DocumentCrudService.completePendingDocument(context.userId, context.documentId, wrappedHtml, {
    title,
    description: context.description,
    tags: context.tags,
    appliedRuleIds: context.appliedRuleIds,
    generationModel: generationModelLabel,
    generationDiagnostics: {
      ...diagnostics,
      artifactDetails: {
        repairCount: state.repairCount,
        criticCycles: diagnostics.criticCycles,
      },
    },
    contentFormat: 'html',
    scratchPads,
  });

  return { [KEYS.outcome]: 'completed' };
}

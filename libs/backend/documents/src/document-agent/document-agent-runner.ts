import { logger } from 'firebase-functions/v2';
import { GraphRecursionError } from '@langchain/langgraph';
import type {
  IDocumentAgentJobPayload,
  IArtifactAgentDiagnostics,
} from '@shared-types';
import { buildFaithfulHtmlConversionPrompt } from '@shared-types';
import type { GenerationJob } from '@study-forge/backend-generation/generation-jobs';
import { createEmptyDiagnostics } from '@study-forge/backend-artifacts/artifact-definition';
import { ARTIFACT_PIPELINE_STATE_KEYS } from '@study-forge/backend-artifacts/artifact-pipeline-state-keys';
import {
  buildLangGraphTraceConfig,
  flushLangSmithTraces,
} from '@study-forge/backend-core/services/langsmith-tracing';
import { resolveEffectiveRules } from '@study-forge/backend-directories/rule-resolution';
import { RuleApplicability } from '@shared-types';
import {
  isIngestSourceKind,
  resolveDocumentAgentRuleMode,
} from './document-agent-rule-mode';
import { documentAgentGraph, DOCUMENT_PIPELINE_RECURSION_LIMIT } from './document-agent-graph';
import { createInitialDocumentAgentState } from './document-agent-state';
import { DocumentAgentPipelineFailedError } from './document-agent-errors';
import type { DocumentRule } from '../document-html/types';
import type { IFileContent } from '@shared-types';

const AGENT_DEFINITION_VERSION = 'document-html-v2';

export interface DocumentAgentContext {
  userId: string;
  directoryId: string;
  documentId: string;
  jobId: string;
  payload: IDocumentAgentJobPayload;
  userPrompt: string;
  files?: IFileContent[];
  rulesText: string;
  rules: DocumentRule[];
  appliedRuleIds: string[];
  titleHint?: string;
  description?: string;
  tags?: string[];
  isIngest: boolean;
  preferHtmlTitle: boolean;
}

function resolveRuleApplicability(
  sourceKind: IDocumentAgentJobPayload['sourceKind'],
): RuleApplicability {
  if (sourceKind === 'upload' || sourceKind === 'paste') {
    return RuleApplicability.UPLOAD;
  }
  return RuleApplicability.PROMPT;
}

function buildIngestContextLabel(payload: IDocumentAgentJobPayload): string | undefined {
  switch (payload.sourceKind) {
    case 'upload':
      return `Source filename: ${payload.sourceFilename || 'upload'}`;
    case 'url': {
      const urls =
        payload.sourceUrls ||
        (payload.sourceUrl ? [payload.sourceUrl] : []);
      if (urls.length === 0) {
        return undefined;
      }
      return `Source URLs:\n${urls.map((url, index) => `${index + 1}. ${url}`).join('\n')}`;
    }
    case 'paste':
      return undefined;
    default:
      return undefined;
  }
}

function buildUserPrompt(payload: IDocumentAgentJobPayload): string {
  if (isIngestSourceKind(payload.sourceKind)) {
    return buildFaithfulHtmlConversionPrompt(
      payload.sourceText || '',
      buildIngestContextLabel(payload),
    );
  }

  switch (payload.sourceKind) {
    case 'prompt':
      return (
        payload.prompt?.trim() || 'Generate a comprehensive learning document.'
      );
    case 'screenshot':
      return payload.prompt?.trim()
        ? `Process the screenshot content. Additional instructions: ${payload.prompt.trim()}`
        : 'Process the screenshot content according to the Domain Rules when present; otherwise extract the visible content as an HTML fragment.';
    case 'content':
      return `Transform the following source content into a comprehensive StudyForge learning document:

${payload.sourceText || payload.prompt || ''}`;
    default:
      return (
        payload.prompt?.trim() || 'Generate a comprehensive learning document.'
      );
  }
}

function parseRulesFromText(rulesText: string): DocumentRule[] {
  if (!rulesText.trim()) {
    return [];
  }
  return [{ name: 'Applied Rules', content: rulesText.trim() }];
}

export function buildDocumentAgentContext(
  job: GenerationJob,
  payload: IDocumentAgentJobPayload,
  rulesText: string,
  appliedRuleIds: string[],
): DocumentAgentContext {
  const isIngest = isIngestSourceKind(payload.sourceKind);

  return {
    userId: job.userId,
    directoryId: job.directoryId,
    documentId: job.recordId,
    jobId: job.id,
    payload,
    userPrompt: buildUserPrompt(payload),
    files: payload.files,
    rulesText,
    rules: parseRulesFromText(rulesText),
    appliedRuleIds,
    titleHint: payload.title,
    description: payload.description,
    tags: payload.tags,
    isIngest,
    preferHtmlTitle: payload.sourceKind === 'paste',
  };
}

export async function prepareDocumentAgentContext(
  job: GenerationJob,
  payload: IDocumentAgentJobPayload,
): Promise<DocumentAgentContext> {
  if (isIngestSourceKind(payload.sourceKind)) {
    return buildDocumentAgentContext(job, payload, '', []);
  }

  const mode = resolveDocumentAgentRuleMode(payload);

  const { text: rulesText, ruleIds: effectiveRuleIds } =
    await resolveEffectiveRules({
      userId: job.userId,
      directoryId: job.directoryId,
      operation: resolveRuleApplicability(payload.sourceKind),
      additionalRuleIds: payload.ruleIds?.length
        ? payload.ruleIds
        : payload.additionalRuleIds,
      mode,
    });

  return buildDocumentAgentContext(job, payload, rulesText, effectiveRuleIds);
}

export async function runDocumentAgentPipeline(
  job: GenerationJob,
  payload: IDocumentAgentJobPayload,
): Promise<void> {
  const agentContext = await prepareDocumentAgentContext(job, payload);
  const isIngest = agentContext.isIngest;
  const diagnostics: IArtifactAgentDiagnostics = {
    ...createEmptyDiagnostics({
      artifactKind: 'documentFromPrompt',
      agentDefinitionVersion: AGENT_DEFINITION_VERSION,
    }),
    orchestrationMode: 'langgraph-runner',
  };

  logger.info('Starting document HTML agent pipeline', {
    userId: job.userId,
    documentId: job.recordId,
    jobId: job.id,
    sourceKind: payload.sourceKind,
    orchestrationMode: 'langgraph-runner',
    pipeline: isIngest ? 'ingest' : 'generate',
  });

  try {
    const finalState = await documentAgentGraph.invoke(
      createInitialDocumentAgentState(agentContext, diagnostics),
      {
        recursionLimit: DOCUMENT_PIPELINE_RECURSION_LIMIT,
        ...buildLangGraphTraceConfig({
          runName: isIngest ? 'document-ingest' : 'document-generation',
          tags: ['langgraph', 'document', payload.sourceKind],
          metadata: { userId: job.userId, jobId: job.id, recordId: job.recordId },
        }),
        configurable: { thread_id: job.id },
      },
    );
    const outcome = finalState[ARTIFACT_PIPELINE_STATE_KEYS.outcome];
    if (outcome === 'failed') {
      throw new DocumentAgentPipelineFailedError(
        finalState[ARTIFACT_PIPELINE_STATE_KEYS.failureMessage] || 'Document agent pipeline failed',
      );
    }
    if (outcome !== 'completed') {
      throw new Error(`Document agent pipeline finished without a terminal outcome (jobId=${job.id})`);
    }
  } catch (error) {
    if (error instanceof GraphRecursionError) {
      throw new DocumentAgentPipelineFailedError(
        `Document LangGraph pipeline exceeded recursionLimit (jobId=${job.id})`,
      );
    }
    throw error;
  } finally {
    await flushLangSmithTraces();
  }
}

import { logger } from 'firebase-functions/v2';
import type { IDocumentFromScreenshotJobPayload, IArtifactAgentDiagnostics, IGenerationModelUsage } from '@shared-types';
import { RuleApplicability, rulesTextRequiresInlineAnnotation } from '@shared-types';
import { DocumentCrudService } from '../document-crud';
import {
  LlmGenerationRouteResolver,
  LlmGenerationService,
  formatGenerationModelLabel,
  toGenerationModelUsage,
} from '@study-forge/backend-llm/llm';
import { isRuleResolutionMode, resolveEffectiveRules } from '@study-forge/backend-directories/rule-resolution';
import { createEmptyDiagnostics, recordModelUsage } from '@study-forge/backend-artifacts/artifact-definition';
import type { GenerationJob } from '@study-forge/backend-generation/generation-jobs';
import type { GenerationRouteResolution } from '@study-forge/backend-llm/llm/llm-generation-route-resolver';
import { findInlineAnnotationRepairTargets, validateInlineAnnotationOutput } from '../document-html/inline-annotation-validator';
import { formatValidationFindings } from '../document-html/types';
import { applyInlineAnnotationRepair, buildInlineAnnotationRepairPrompt } from './inline-annotation-repair';

const AGENT_DEFINITION_VERSION = 'screenshot-document-v2';
const MAX_INLINE_ANNOTATION_REPAIRS = 2;
const MAX_LOCAL_ANNOTATION_TARGETS = 24;

export async function runScreenshotDocumentAgentPipeline(
  job: GenerationJob,
  data: IDocumentFromScreenshotJobPayload
): Promise<void> {
  const routeResolution = await LlmGenerationRouteResolver.resolve('documentFromScreenshot', {
    userId: job.userId,
  });

  if (routeResolution.workflow !== 'agentic') {
    throw new Error('Screenshot agent pipeline requires agentic workflow route');
  }

  const diagnostics: IArtifactAgentDiagnostics = {
    ...createEmptyDiagnostics({
      artifactKind: 'documentFromScreenshot',
      agentDefinitionVersion: AGENT_DEFINITION_VERSION,
    }),
    artifactDetails: {
      generationRoute: {
        kind: routeResolution.kind,
        workflow: routeResolution.workflow,
        connectionId: routeResolution.route.connectionId,
        model: routeResolution.route.model,
        llmSetupId: routeResolution.llmSetupId,
        userGroupId: routeResolution.userGroupId,
      },
    },
  };

  const mode = data.ruleIds?.length
    ? isRuleResolutionMode(data.ruleResolutionMode)
      ? data.ruleResolutionMode
      : 'explicit-only'
    : 'inherit';

  const { text: rulesText, ruleIds: effectiveRuleIds } = await resolveEffectiveRules({
    userId: job.userId,
    directoryId: job.directoryId,
    operation: RuleApplicability.PROMPT,
    additionalRuleIds: data.ruleIds || data.additionalRuleIds || [],
    mode,
  });

  const extractStartMs = Date.now();
  let draft = await LlmGenerationService.generateDocumentFromScreenshot(
    job.userId,
    data.imageBase64,
    data.prompt,
    rulesText || undefined
  );
  diagnostics.generatorAttempts += 1;
  recordModelUsage(diagnostics, {
    role: 'generator',
    capability: 'documentFromScreenshot',
    model: routeResolution.route.model,
    durationMs: Date.now() - extractStartMs,
  });

  const extractDraft = draft;
  diagnostics.artifactDetails = {
    ...diagnostics.artifactDetails,
    extractDraft,
  };

  if (!draft.trim()) {
    diagnostics.residuals.push({
      gateId: 'nonEmptyDraft',
      severity: 'blocker',
      message: 'Screenshot extraction produced empty content',
    });
  }

  if (rulesText?.trim()) {
    const complianceStartMs = Date.now();
    let needsRefinement = true;
    let complianceSummary: string | undefined;
    try {
      const compliance = await LlmGenerationService.evaluateScreenshotRuleCompliance(
        routeResolution,
        draft,
        data.prompt,
        rulesText
      );
      needsRefinement = !compliance.passed;
      complianceSummary = compliance.summary;
      if (!compliance.passed) {
        diagnostics.residuals.push({
          gateId: 'ruleCompliance',
          severity: 'warning',
          message: compliance.summary || 'Rule compliance review reported issues',
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      complianceSummary = 'The compliance review was unavailable. Apply every Domain Rule to the draft.';
      logger.warn('Screenshot rule compliance review failed; attempting rule refinement', {
        userId: job.userId,
        jobId: job.id,
        documentId: job.recordId,
        error: message,
        durationMs: Date.now() - complianceStartMs,
      });
      diagnostics.residuals.push({
        gateId: 'ruleCompliance',
        severity: 'warning',
        message: `Compliance review unavailable; rule refinement required: ${message}`,
      });
    } finally {
      diagnostics.criticCycles += 1;
      recordModelUsage(diagnostics, {
        role: 'critic',
        capability: 'documentFromScreenshot',
        model: routeResolution.route.model,
        durationMs: Date.now() - complianceStartMs,
      });
    }

    if (needsRefinement) {
      const refineStartMs = Date.now();
      try {
        const refined = await LlmGenerationService.refineScreenshotDocumentForRules(
          routeResolution,
          draft,
          rulesText,
          complianceSummary,
          data.prompt
        );
        if (!refined.trim()) {
          throw new Error('Rule refinement returned empty content');
        }
        draft = refined;
        diagnostics.repairCount += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error('Screenshot rule refinement failed; refusing to complete untransformed draft', {
          userId: job.userId,
          jobId: job.id,
          documentId: job.recordId,
          error: message,
          durationMs: Date.now() - refineStartMs,
        });
        throw new Error(`Screenshot rule transformation failed: ${message}`);
      } finally {
        recordModelUsage(diagnostics, {
          role: 'refiner',
          capability: 'documentFromScreenshot',
          model: routeResolution.route.model,
          durationMs: Date.now() - refineStartMs,
        });
      }
    }

    if (rulesTextRequiresInlineAnnotation(rulesText)) {
      draft = await enforceInlineAnnotation({
        routeResolution,
        draft,
        rulesText,
        userPrompt: data.prompt,
        diagnostics,
        job,
      });
    }
  }

  const title = resolveScreenshotTitle({
    generatedContent: draft,
    title: data.title,
    prompt: data.prompt,
  });

  const generationModelUsage: IGenerationModelUsage[] = [
    toGenerationModelUsage(routeResolution, diagnostics.modelUsage[0]?.durationMs),
  ];

  for (const entry of diagnostics.modelUsage.slice(1)) {
    generationModelUsage.push({
      kind: 'documentFromScreenshot',
      role: 'agent',
      workflow: routeResolution.workflow,
      modality: routeResolution.modality,
      providerKind: routeResolution.route.providerType,
      connectionId: routeResolution.route.connectionId,
      model: entry.model || routeResolution.route.model,
      llmSetupId: routeResolution.llmSetupId,
      userGroupId: routeResolution.userGroupId,
      durationMs: entry.durationMs,
    });
  }

  await DocumentCrudService.completePendingDocument(job.userId, job.recordId, draft, {
    title,
    description: 'Captured from screenshot',
    tags: ['screenshot', 'captured', 'agentic'],
    appliedRuleIds: effectiveRuleIds,
    generationModel: formatGenerationModelLabel(routeResolution.route),
    generationModelUsage,
    generationDiagnostics: diagnostics,
  });

  logger.info('Screenshot agentic document generation completed', {
    userId: job.userId,
    documentId: job.recordId,
    residualCount: diagnostics.residuals.length,
  });
}

async function enforceInlineAnnotation(params: {
  routeResolution: GenerationRouteResolution;
  draft: string;
  rulesText: string;
  userPrompt?: string;
  diagnostics: IArtifactAgentDiagnostics;
  job: GenerationJob;
}): Promise<string> {
  const rules = [{ name: 'Applied Rules', content: params.rulesText }];
  let draft = params.draft;
  let findings = validateInlineAnnotationOutput(draft, rules);

  for (
    let attempt = 0;
    findings.length > 0 && attempt < MAX_INLINE_ANNOTATION_REPAIRS;
    attempt += 1
  ) {
    const summary = formatValidationFindings(findings);
    params.diagnostics.residuals.push({
      gateId: 'inlineAnnotation',
      severity: 'warning',
      message: summary,
    });

    const refineStartMs = Date.now();
    try {
      const refined = await LlmGenerationService.refineScreenshotDocumentForRules(
        params.routeResolution,
        draft,
        params.rulesText,
        summary,
        params.userPrompt,
      );
      if (!refined.trim()) {
        throw new Error('Rule refinement returned empty content');
      }
      draft = refined;
      params.diagnostics.repairCount += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('Screenshot inline annotation rewrite failed', {
        userId: params.job.userId,
        jobId: params.job.id,
        documentId: params.job.recordId,
        error: message,
        durationMs: Date.now() - refineStartMs,
      });
      throw new Error(`Screenshot rule transformation failed: ${message}`);
    } finally {
      recordModelUsage(params.diagnostics, {
        role: 'refiner',
        capability: 'documentFromScreenshot',
        model: params.routeResolution.route.model,
        durationMs: Date.now() - refineStartMs,
      });
    }

    findings = validateInlineAnnotationOutput(draft, rules);
  }

  if (findings.length > 0 && findings.every((finding) => finding.code === 'INLINE_ANNOTATION_MISSING')) {
    const targets = findInlineAnnotationRepairTargets(draft, rules);
    if (targets.length > 0 && targets.length <= MAX_LOCAL_ANNOTATION_TARGETS) {
      const repairStartMs = Date.now();
      try {
        const response = await LlmGenerationService.generateText(
          params.job.userId,
          'documentFromScreenshot',
          buildInlineAnnotationRepairPrompt(targets),
          {
            profile: 'deterministicUtility',
            flow: 'screenshot.compliance',
            logLabel: 'Screenshot inline annotation repair',
            successLogMessage: 'Screenshot inline annotation repair generated',
          },
        );
        const repaired = applyInlineAnnotationRepair(draft, targets, response);
        const remaining = validateInlineAnnotationOutput(repaired, rules);
        if (remaining.length === 0) {
          draft = repaired;
          findings = remaining;
          params.diagnostics.repairCount += 1;
        } else {
          logger.warn('Screenshot localized inline annotation repair left validation findings', {
            jobId: params.job.id,
            documentId: params.job.recordId,
            findings: formatValidationFindings(remaining),
          });
        }
      } catch (error) {
        logger.warn('Screenshot localized inline annotation repair failed', {
          jobId: params.job.id,
          documentId: params.job.recordId,
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        recordModelUsage(params.diagnostics, {
          role: 'refiner',
          capability: 'documentFromScreenshot',
          model: params.routeResolution.route.model,
          durationMs: Date.now() - repairStartMs,
        });
      }
    }
  }

  if (findings.length > 0) {
    const message = formatValidationFindings(findings);
    params.diagnostics.residuals.push({
      gateId: 'inlineAnnotation',
      severity: 'blocker',
      message,
    });
    throw new Error(`Screenshot inline annotation check failed: ${message}`);
  }

  return draft;
}

function resolveScreenshotTitle({
  generatedContent,
  title,
  prompt,
}: {
  generatedContent: string;
  title?: string;
  prompt?: string;
}): string {
  if (title?.trim()) {
    return title.trim();
  }

  const titleMatch = generatedContent.match(/^#\s+(.+)$/m);
  if (titleMatch?.[1]) {
    return titleMatch[1].trim();
  }

  if (prompt?.trim()) {
    const trimmedPrompt = prompt.trim();
    return trimmedPrompt.length > 50 ? `${trimmedPrompt.substring(0, 50)}...` : trimmedPrompt;
  }

  return 'Captured Document';
}

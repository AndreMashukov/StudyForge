import { logger } from 'firebase-functions/v2';
import type { IArtifactAgentDiagnostics, IArtifactCriticResult } from '@shared-types';
import { verifyDiagramQuizCriticResponse } from '@study-forge/backend-llm/llm/diagram-quiz-verification';
import { isLlmEmptyResponseError } from '@study-forge/backend-llm/llm/llm-empty-response-error';
import { DiagramQuizPromptBuilder } from '@study-forge/backend-llm/llm/prompt-builder';
import { LlmGenerationService } from '@study-forge/backend-llm/llm';
import type {
  ArtifactAgentContext,
  ArtifactGateFailure,
  ArtifactRepairStrategy,
} from '../artifact-definition';
import {
  recordModelUsage,
  runArtifactGates,
} from '../artifact-definition';
import {
  type IDiagramQuizDraft,
} from './diagram-quiz-types';
import { restoreMermaidFullLabels } from '../mermaid/apply-mermaid-label-tooltips';
import {
  diagramQuizGates,
  getFirstRepairTarget,
  trackDiagramQuizArtifactDetails,
} from './diagram-quiz-gates';
import {
  diagramQuizRepairTargetKey,
  readDiagramQuizEscalationDetails,
  recordDiagramQuizRepairAttempt,
  resolveDiagramQuizAgentRouteCapability,
  resolveDiagramQuizRefineRouteCapability,
} from './diagram-quiz-escalation';

const MAX_DIAGRAM_FIXES = 12;
/** Failures that depend on all four options, so the whole question is repaired. */
const QUESTION_REPAIR_GATES = new Set(['visualComplexity', 'duplicateOptions', 'cutLabels']);

function ensureArtifactDetails(
  diagnostics: IArtifactAgentDiagnostics,
): Record<string, unknown> {
  if (!diagnostics.artifactDetails || typeof diagnostics.artifactDetails !== 'object') {
    diagnostics.artifactDetails = {};
  }
  return diagnostics.artifactDetails as Record<string, unknown>;
}

function assertFourDiagrams(
  diagrams: string[]
): [string, string, string, string] {
  if (diagrams.length !== 4 || diagrams.some((diagram) => !diagram?.trim())) {
    throw new Error('Question must contain exactly 4 non-empty diagrams');
  }
  return [diagrams[0], diagrams[1], diagrams[2], diagrams[3]];
}

function findQuestionRepairFailure(
  failures: ArtifactGateFailure[]
): ArtifactGateFailure | undefined {
  return failures.find(
    ({ severity, gateId }) => severity === 'blocker' && QUESTION_REPAIR_GATES.has(gateId)
  );
}

export const diagramQuizRepairStrategy: ArtifactRepairStrategy<IDiagramQuizDraft> = {
  async repair(draft, failures, context, diagnostics) {
    const details = (diagnostics.artifactDetails || {}) as {
      diagramsFixed?: number;
      autoRepairFailures?: Array<{
        questionIndex: number;
        diagramIndex: number;
        lastError: string;
      }>;
    };
    const diagramsFixed = details.diagramsFixed ?? 0;
    if (diagramsFixed >= MAX_DIAGRAM_FIXES) {
      return draft;
    }

    const questionFailure = findQuestionRepairFailure(failures);
    if (questionFailure && typeof questionFailure.repairTarget?.questionIndex === 'number') {
      const questionIndex = questionFailure.repairTarget.questionIndex;
      const question = draft.questions[questionIndex];
      if (!question) {
        return draft;
      }

      const artifactDetails = ensureArtifactDetails(diagnostics);
      const targetKey = diagramQuizRepairTargetKey(questionIndex);
      const escalationDetails = readDiagramQuizEscalationDetails(artifactDetails);
      const routeCapability = resolveDiagramQuizAgentRouteCapability(
        escalationDetails,
        targetKey,
      );

      try {
        const startedAt = Date.now();
        const rebalanced = await LlmGenerationService.rebalanceDiagramQuizQuestion(
          context.userId,
          {
            sourceContent: context.sourceContent,
            questionText: question.question,
            correctAnswer: question.correctAnswer,
            diagrams: assertFourDiagrams(question.diagrams.map((diagram) => restoreMermaidFullLabels(diagram))),
            validationError: failures
              .filter(({ severity, repairTarget }) =>
                severity === 'blocker' && repairTarget?.questionIndex === questionIndex)
              .map(({ message }) => message)
              .join('\n'),
            syntaxRules: DiagramQuizPromptBuilder.getDiagramSyntaxRulesExcerpt(),
            routeCapability,
          }
        );
        question.diagrams = rebalanced.map((diagram, index) =>
          restoreMermaidFullLabels(diagram, question.diagrams[index]),
        );
        trackDiagramQuizArtifactDetails(diagnostics, {
          diagramsFixed: diagramsFixed + 4,
        });
        recordModelUsage(diagnostics, {
          role: 'repair',
          capability: routeCapability,
          durationMs: Date.now() - startedAt,
        });
      } catch (error) {
        const autoRepairFailures = [...(details.autoRepairFailures || [])];
        autoRepairFailures.push({
          questionIndex,
          diagramIndex: questionFailure.repairTarget.diagramIndex ?? 0,
          lastError: error instanceof Error ? error.message : String(error),
        });
        trackDiagramQuizArtifactDetails(diagnostics, {
          diagramsFixed,
          autoRepairFailures,
        });
      } finally {
        // Tracking above replaces `artifactDetails`, so count on the current object.
        recordDiagramQuizRepairAttempt(ensureArtifactDetails(diagnostics), targetKey);
      }

      return draft;
    }

    const target = getFirstRepairTarget(failures);
    if (!target) {
      return draft;
    }

    const { questionIndex, diagramIndex } = target;
    const question = draft.questions[questionIndex];
    if (!question) {
      return draft;
    }

    const brokenDiagram = question.diagrams[diagramIndex];
    const failureMessage =
      failures.find(
        (failure) =>
          failure.severity === 'blocker' &&
          failure.repairTarget?.questionIndex === questionIndex &&
          (failure.repairTarget.diagramIndex ?? diagramIndex) === diagramIndex
      )?.message || 'Diagram failed validation';

    const artifactDetails = ensureArtifactDetails(diagnostics);
    const targetKey = diagramQuizRepairTargetKey(questionIndex, diagramIndex);
    const escalationDetails = readDiagramQuizEscalationDetails(artifactDetails);
    const routeCapability = resolveDiagramQuizAgentRouteCapability(
      escalationDetails,
      targetKey,
    );

    try {
      const startedAt = Date.now();
      const fixedDiagram = await LlmGenerationService.repairDiagramQuizDiagram(context.userId, {
        sourceContent: context.sourceContent,
        questionText: question.question,
        brokenDiagram: restoreMermaidFullLabels(brokenDiagram),
        parseError: failureMessage,
        syntaxRules: DiagramQuizPromptBuilder.getDiagramSyntaxRulesExcerpt(),
        routeCapability,
      });
      question.diagrams[diagramIndex] = restoreMermaidFullLabels(fixedDiagram, brokenDiagram);
      trackDiagramQuizArtifactDetails(diagnostics, {
        diagramsFixed: diagramsFixed + 1,
      });
      recordModelUsage(diagnostics, {
        role: 'repair',
        capability: routeCapability,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      const autoRepairFailures = [...(details.autoRepairFailures || [])];
      autoRepairFailures.push({
        questionIndex,
        diagramIndex,
        lastError: error instanceof Error ? error.message : String(error),
      });
      trackDiagramQuizArtifactDetails(diagnostics, {
        diagramsFixed,
        autoRepairFailures,
      });
    } finally {
      // Tracking above replaces `artifactDetails`, so count on the current object.
      recordDiagramQuizRepairAttempt(ensureArtifactDetails(diagnostics), targetKey);
    }

    return draft;
  },
};

/** Repeats the review in the critic loop without editing a draft on missing or invalid feedback. */
function repeatReview(): IArtifactCriticResult {
  return { overallVerdict: 'fail', items: [] };
}

export const diagramQuizCriticStrategy = {
  async criticize(
    draft: IDiagramQuizDraft,
    context: ArtifactAgentContext,
    diagnostics: IArtifactAgentDiagnostics
  ): Promise<IArtifactCriticResult> {
    // Normalize any repaired draft before the semantic critic sees it.
    const { passed, failures } = await runArtifactGates(
      diagramQuizGates, draft, context,
    );
    if (!passed) {
      const blockers = failures.filter((failure) => failure.severity === 'blocker');
      return {
        overallVerdict: 'revise',
        items: draft.questions.map((_question, itemIndex) => {
          const issues = blockers
            .filter((failure) => {
              const target = failure.repairTarget?.questionIndex;
              return target === undefined || target === itemIndex;
            })
            .map((failure) => failure.message);
          return { itemIndex, severity: issues.length ? 'blocker' : 'ok', issues };
        }),
      };
    }
    const artifactDetails = ensureArtifactDetails(diagnostics);
    const escalationDetails = readDiagramQuizEscalationDetails(artifactDetails);
    const routeCapability = resolveDiagramQuizRefineRouteCapability(escalationDetails);
    const criticCapability =
      routeCapability === 'escalation' ? 'escalation' : 'diagramQuizAgent';

    const startedAt = Date.now();
    let raw: string;
    try {
      raw = await LlmGenerationService.runDiagramQuizCritic(context.userId, {
        sourceContent: context.sourceContent,
        draft,
        routeCapability: criticCapability,
      });
    } catch (error) {
      // Any other failure, such as missing credits, still ends the run.
      if (!isLlmEmptyResponseError(error)) throw error;
      logger.warn('Diagram quiz critic returned no answer', {
        jobId: context.jobId,
        error: error.message,
      });
      return repeatReview();
    } finally {
      recordModelUsage(diagnostics, {
        role: 'critic',
        capability: criticCapability,
        durationMs: Date.now() - startedAt,
      });
    }

    try {
      return verifyDiagramQuizCriticResponse(
        raw, context.sourceContent.content, draft.questions,
      );
    } catch {
      logger.warn('Diagram quiz critic returned invalid verification', { jobId: context.jobId });
      return repeatReview();
    }
  },
};

export const diagramQuizRefinerStrategy = {
  async refine(
    draft: IDiagramQuizDraft,
    criticResult: IArtifactCriticResult,
    context: ArtifactAgentContext,
    diagnostics: IArtifactAgentDiagnostics
  ): Promise<IDiagramQuizDraft> {
    const failingIndexes = criticResult.items
      .filter((item) => item.severity !== 'ok')
      .map((item) => item.itemIndex);

    if (failingIndexes.length === 0) {
      return draft;
    }

    const artifactDetails = ensureArtifactDetails(diagnostics);
    const routeCapability = resolveDiagramQuizRefineRouteCapability(
      readDiagramQuizEscalationDetails(artifactDetails),
    );

    const startedAt = Date.now();
    try {
      const refined = await LlmGenerationService.refineDiagramQuiz(context.userId, {
        sourceContent: context.sourceContent,
        draft: {
          ...draft,
          questions: draft.questions.map((question) => ({
            ...question,
            diagrams: question.diagrams.map((diagram) => restoreMermaidFullLabels(diagram)),
          })),
        },
        criticResult,
        failingQuestionIndexes: failingIndexes,
        enhancedPrompt: context.enhancedPrompt,
        routeCapability,
      });
      recordModelUsage(diagnostics, {
        role: 'refiner',
        capability: routeCapability,
        durationMs: Date.now() - startedAt,
      });
      return {
        ...refined,
        questions: refined.questions.map((question, index) => {
          const original = draft.questions[index];
          if (!failingIndexes.includes(index)) return original;
          return {
            ...question,
            diagrams: question.diagrams.map((diagram, option) =>
              restoreMermaidFullLabels(diagram, original.diagrams[option]),
            ),
          };
        }),
      };
    } catch (error) {
      logger.warn('Diagram quiz refine failed; keeping pre-refine draft', {
        error: error instanceof Error ? error.message : String(error),
        failingIndexes,
      });
      recordModelUsage(diagnostics, {
        role: 'refiner',
        capability: routeCapability,
        durationMs: Date.now() - startedAt,
      });
      return draft;
    }
  },
};

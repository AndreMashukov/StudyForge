import type { RunnableConfig } from '@langchain/core/runnables';
import type { AgentQuestion, AgentMessageStreamEvent } from '@shared-types';
import { normalizeAgentQuestions } from '@shared-types';
import {
  buildGroundedToolReply,
  buildIncompleteDocumentReply,
  buildPlannerUserMessage,
  countDocumentSubmissions,
  getRequestedDocumentCount,
} from '../../runner/agent-plan-execute-helpers';
import { WORKSPACE_AGENT_STATE_KEYS } from '../workspace-agent-state-keys';
import type { WorkspaceAgentState } from '../workspace-agent-state';
import { WorkspaceAgentStateValue } from '../workspace-agent-state';
import { readWorkspaceAgentConfig } from '../workspace-agent-config';
import { reconcileStreamedPlannerReply } from '../planner-response-delta-extractor';
import { callWorkspacePlannerModel } from '../workspace-agent-planner-llm';
import {
  FORCED_CREATE_DOCUMENT_STEP,
  MAX_PLAN_STEPS,
  MAX_REPLAN_CYCLES,
} from '../workspace-agent-limits';
import { logNodeEnter, logNodeExitError, logNodeExitOk } from './node-logger';
import { throwIfAgentRequestAborted } from '../../runner/agent-request-abort';

const NODE_NAME = 'planner';

export type PlannerNodeResult = Partial<WorkspaceAgentState>;

export function shouldRunFinalPlanner(
  state: WorkspaceAgentState,
  needsDocumentWork = false,
): boolean {
  const intent = state[WORKSPACE_AGENT_STATE_KEYS.plannerIntent];
  if (intent === 'final') {
    return true;
  }

  const planSteps = state[WORKSPACE_AGENT_STATE_KEYS.planSteps] ?? [];
  const pastSteps = state[WORKSPACE_AGENT_STATE_KEYS.pastSteps] ?? [];
  const finalReply = state[WORKSPACE_AGENT_STATE_KEYS.finalReply];
  const executedStepCount =
    state[WORKSPACE_AGENT_STATE_KEYS.executedStepCount] ?? 0;
  const replanCycle = state[WORKSPACE_AGENT_STATE_KEYS.replanCycle] ?? 0;

  if (finalReply) {
    return false;
  }

  if (pastSteps.length === 0) {
    return false;
  }

  if (executedStepCount >= MAX_PLAN_STEPS || replanCycle >= MAX_REPLAN_CYCLES) {
    return true;
  }

  return !needsDocumentWork && planSteps.length === 0 && intent === 'replan';
}

function emitPlannerReplyDeltas(input: {
  parsedReply: string;
  streamedUserReply: string;
  onEvent?: (event: AgentMessageStreamEvent) => void;
}): { reply: string; streamed: boolean } {
  const reconciled = reconcileStreamedPlannerReply({
    parsedReply: input.parsedReply,
    streamedUserReply: input.streamedUserReply,
  });
  if (reconciled.remainder.length > 0) {
    input.onEvent?.({ type: 'delta', text: reconciled.remainder });
  }
  return { reply: reconciled.reply, streamed: reconciled.streamed };
}

export function buildFallbackFinalReply(state: WorkspaceAgentState): string {
  const outcomes = state[WORKSPACE_AGENT_STATE_KEYS.allToolOutcomes] ?? [];
  const grounded = buildGroundedToolReply(outcomes);
  if (grounded) {
    return grounded;
  }

  const pastSteps = state[WORKSPACE_AGENT_STATE_KEYS.pastSteps] ?? [];
  return pastSteps.length > 0
    ? 'I completed the planned steps but could not compose a final reply.'
    : 'I could not complete your request within the planning limits.';
}

async function completeWithReply(input: {
  state: WorkspaceAgentState;
  reply: string;
  streamed: boolean;
  questions?: AgentQuestion[];
}): Promise<PlannerNodeResult> {
  logNodeExitOk(NODE_NAME, input.state);
  return {
    [WORKSPACE_AGENT_STATE_KEYS.finalReply]: input.reply,
    [WORKSPACE_AGENT_STATE_KEYS.questions]: input.questions ?? [],
    [WORKSPACE_AGENT_STATE_KEYS.streamedFinalReply]: input.streamed,
    [WORKSPACE_AGENT_STATE_KEYS.plannerIntent]: 'complete',
    [WORKSPACE_AGENT_STATE_KEYS.agentOutcome]: 'succeeded',
  };
}

export async function plannerNode(
  state: typeof WorkspaceAgentStateValue.State,
  config: RunnableConfig,
): Promise<PlannerNodeResult> {
  logNodeEnter(NODE_NAME, state);
  try {
    const runtime = readWorkspaceAgentConfig(config);
    const toolCatalog = runtime.toolSession.listToolCatalog();
    const canCreateDocument = toolCatalog.some(
      ({ name }) => name === 'create_document',
    );
    const objective = state[WORKSPACE_AGENT_STATE_KEYS.objective];
    const systemPrompt = state[WORKSPACE_AGENT_STATE_KEYS.systemPrompt];
    const history = state[WORKSPACE_AGENT_STATE_KEYS.history] ?? [];
    const pastSteps = state[WORKSPACE_AGENT_STATE_KEYS.pastSteps] ?? [];
    const planSteps = state[WORKSPACE_AGENT_STATE_KEYS.planSteps] ?? [];
    const allToolOutcomes =
      state[WORKSPACE_AGENT_STATE_KEYS.allToolOutcomes] ?? [];
    const plannerIntent =
      state[WORKSPACE_AGENT_STATE_KEYS.plannerIntent] ?? 'initial';

    throwIfAgentRequestAborted(runtime.abortSignal);

    if (!objective || !systemPrompt) {
      logNodeExitOk(NODE_NAME, state);
      return {
        [WORKSPACE_AGENT_STATE_KEYS.agentOutcome]: 'failed',
        [WORKSPACE_AGENT_STATE_KEYS.failureMessage]:
          'Planner requires objective and systemPrompt',
      };
    }

    const requestedDocuments =
      state[WORKSPACE_AGENT_STATE_KEYS.requestedDocuments] ??
      getRequestedDocumentCount(objective);
    const submittedDocuments = countDocumentSubmissions(allToolOutcomes);
    const remainingDocuments = Math.max(
      0,
      requestedDocuments - submittedDocuments,
    );
    const needsDocumentWork = canCreateDocument && remainingDocuments > 0;
    const hasCreatedFolder = allToolOutcomes.some(
      (outcome) => outcome.ok && outcome.name === 'create_directory',
    );
    const recoveryStep = [
      FORCED_CREATE_DOCUMENT_STEP,
      `Submit ${remainingDocuments} remaining distinct document(s).`,
      hasCreatedFolder
        ? 'Reuse the folder in verified results.'
        : 'Resolve the requested folder if needed.',
      'Read the source if needed. Skip optional prompt or blueprint searches unless requested.',
    ].join(' ');
    // Identical recovery steps mean the last attempt made no progress on the
    // remaining submissions or destination. Finish with the verified count.
    const isFinal =
      shouldRunFinalPlanner(state, needsDocumentWork) ||
      (needsDocumentWork && pastSteps.at(-1)?.step === recoveryStep);
    if (isFinal && needsDocumentWork) {
      return completeWithReply({
        state,
        reply: buildIncompleteDocumentReply(
          requestedDocuments,
          submittedDocuments,
        ),
        streamed: false,
      });
    }

    const isReplan = plannerIntent !== 'initial';
    runtime.onEvent?.({
      type: 'status',
      message: isFinal
        ? 'Planning final reply...'
        : isReplan
          ? 'Planning next steps...'
          : 'Planning...',
    });

    const generated = allToolOutcomes.flatMap((outcome) => {
      if (!outcome.ok || !outcome.result || typeof outcome.result !== 'object')
        return [];
      if (
        outcome.name === 'list_documents' ||
        outcome.name === 'list_artifacts'
      ) {
        return Array.isArray(outcome.result)
          ? outcome.result.flatMap((item) => {
              if (
                !item ||
                typeof item !== 'object' ||
                !('id' in item) ||
                typeof item.id !== 'string'
              )
                return [];
              return [
                {
                  id: item.id,
                  itemType:
                    outcome.name === 'list_documents'
                      ? 'document'
                      : 'itemType' in item && typeof item.itemType === 'string'
                        ? item.itemType
                        : '',
                },
              ];
            })
          : [];
      }
      if (
        outcome.name !== 'create_document' &&
        !outcome.name.startsWith('generate_')
      )
        return [];
      const result = outcome.result;
      // These two tools name their IDs differently from the other generators.
      if ('quizId' in result && typeof result.quizId === 'string')
        return [{ id: result.quizId, itemType: 'quiz' }];
      if (
        'flashcardSetId' in result &&
        typeof result.flashcardSetId === 'string'
      )
        return [{ id: result.flashcardSetId, itemType: 'flashcard' }];
      const id =
        'id' in result && typeof result.id === 'string' ? result.id : undefined;
      const itemType =
        outcome.name === 'create_document'
          ? 'document'
          : 'itemType' in result && typeof result.itemType === 'string'
            ? result.itemType
            : undefined;
      return id && itemType ? [{ id, itemType }] : [];
    });
    let currentStatus = '';
    if (
      generated.length &&
      !allToolOutcomes.some(
        (outcome) => outcome.ok && outcome.name === 'propose_library_changes',
      ) &&
      runtime.toolSession
        .listToolCatalog()
        .some(({ name }) => name === 'get_generation_status')
    ) {
      try {
        const snapshot = await runtime.toolSession.callTool(
          'get_generation_status',
          { items: generated.slice(-40) },
        );
        currentStatus = `\nCurrent generation status (fresh canonical reads; overrides older status claims):\n${JSON.stringify(snapshot)}\nA missing record is deleted, not failed. Completed means generated, not content-verified.`;
      } catch {
        currentStatus =
          '\nCurrent generation status could not be verified. Do not claim it is still pending or completed from an old snapshot.';
      }
    }

    const { output: plannerOutput, streamedUserReply } =
      await callWorkspacePlannerModel({
        userId: runtime.userId,
        systemPrompt,
        userMessage: buildPlannerUserMessage({
          objective: objective + currentStatus,
          history,
          pastSteps,
          remainingPlan: isReplan && !isFinal ? planSteps : undefined,
          remainingDocuments: canCreateDocument ? remainingDocuments : 0,
          forceFinalResponse: isFinal,
        }),
        toolCatalog,
        isReplan: isReplan || isFinal,
        recoverOutcomes: allToolOutcomes,
        signal: runtime.abortSignal,
        onUserReplyDelta: needsDocumentWork
          ? undefined
          : (text) => {
              runtime.onEvent?.({ type: 'delta', text });
            },
      });
    throwIfAgentRequestAborted(runtime.abortSignal);

    const questions =
      plannerOutput.type === 'response'
        ? normalizeAgentQuestions(plannerOutput.questions)
        : [];
    if (
      plannerOutput.type === 'response' &&
      (!needsDocumentWork || questions.length > 0)
    ) {
      const emitted = emitPlannerReplyDeltas({
        parsedReply: plannerOutput.response,
        streamedUserReply,
        onEvent: runtime.onEvent,
      });
      return completeWithReply({
        state,
        reply: emitted.reply,
        streamed: emitted.streamed,
        questions,
      });
    }

    if (isFinal) {
      return completeWithReply({
        state,
        reply: buildFallbackFinalReply(state),
        streamed: false,
      });
    }

    logNodeExitOk(NODE_NAME, state);
    return {
      [WORKSPACE_AGENT_STATE_KEYS.planSteps]:
        plannerOutput.type === 'plan' ? plannerOutput.steps : [recoveryStep],
      [WORKSPACE_AGENT_STATE_KEYS.plannerIntent]: 'replan',
      [WORKSPACE_AGENT_STATE_KEYS.replanCycle]:
        (state[WORKSPACE_AGENT_STATE_KEYS.replanCycle] ?? 0) +
        (isReplan && plannerOutput.type === 'plan' ? 1 : 0),
    };
  } catch (err) {
    logNodeExitError(NODE_NAME, state, err);
    const message =
      err instanceof Error ? err.message : 'Workspace planner failed';
    return {
      [WORKSPACE_AGENT_STATE_KEYS.agentOutcome]: 'failed',
      [WORKSPACE_AGENT_STATE_KEYS.failureMessage]: message,
    };
  }
}

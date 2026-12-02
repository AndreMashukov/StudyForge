import type { RunnableConfig } from '@langchain/core/runnables';
import type { AgentQuestion, AgentMessageStreamEvent } from '@shared-types';
import { normalizeAgentQuestions } from '@shared-types';
import {
  UNGROUNDED_CREATE_FALLBACK,
  buildGroundedToolReply,
  buildPlannerUserMessage,
  shouldBlockUngroundedCreateResponse,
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

export function shouldRunFinalPlanner(state: WorkspaceAgentState): boolean {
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

  return planSteps.length === 0 && intent === 'replan';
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

    if (shouldRunFinalPlanner(state)) {
      runtime.onEvent?.({
        type: 'status',
        message: 'Planning final reply...',
      });

      const blocked =
        !state[WORKSPACE_AGENT_STATE_KEYS.libraryChanges] &&
        shouldBlockUngroundedCreateResponse({
          objective,
          outcomes: allToolOutcomes,
        });
      const { output: finalOutput, streamedUserReply } =
        await callWorkspacePlannerModel({
          userId: runtime.userId,
          systemPrompt,
          userMessage: buildPlannerUserMessage({
            objective,
            history,
            pastSteps,
            forceFinalResponse: true,
          }),
          toolCatalog: runtime.toolSession.listToolCatalog(),
          isReplan: true,
          recoverOutcomes: allToolOutcomes,
          signal: runtime.abortSignal,
          onUserReplyDelta: blocked
            ? undefined
            : (text) => {
                runtime.onEvent?.({ type: 'delta', text });
              },
        });
      throwIfAgentRequestAborted(runtime.abortSignal);

      const finalQuestions =
        finalOutput.type === 'response'
          ? normalizeAgentQuestions(finalOutput.questions)
          : [];
      // Questions claim nothing was created, so they pass the create guard.
      const replyBlocked =
        !state[WORKSPACE_AGENT_STATE_KEYS.libraryChanges] &&
        shouldBlockUngroundedCreateResponse({
          objective,
          outcomes: allToolOutcomes,
          questionCount: finalQuestions.length,
        });

      if (!replyBlocked && finalOutput.type === 'response') {
        const emitted = emitPlannerReplyDeltas({
          parsedReply: finalOutput.response,
          streamedUserReply,
          onEvent: runtime.onEvent,
        });
        return completeWithReply({
          state,
          reply: emitted.reply,
          streamed: emitted.streamed,
          questions: finalQuestions,
        });
      }

      const reply = replyBlocked
        ? UNGROUNDED_CREATE_FALLBACK
        : buildFallbackFinalReply(state);
      return completeWithReply({ state, reply, streamed: false });
    }

    const isInitial = plannerIntent === 'initial' && pastSteps.length === 0;
    const isReplan = plannerIntent === 'replan' || pastSteps.length > 0;

    if (isInitial) {
      runtime.onEvent?.({ type: 'status', message: 'Planning...' });
    } else if (isReplan) {
      runtime.onEvent?.({ type: 'status', message: 'Planning next steps...' });
    }

    const blocked =
      !state[WORKSPACE_AGENT_STATE_KEYS.libraryChanges] &&
      shouldBlockUngroundedCreateResponse({
        objective,
        outcomes: allToolOutcomes,
      });
    const { output: plannerOutput, streamedUserReply } =
      await callWorkspacePlannerModel({
        userId: runtime.userId,
        systemPrompt,
        userMessage: buildPlannerUserMessage({
          objective,
          history,
          pastSteps,
          remainingPlan: isReplan ? planSteps : undefined,
        }),
        toolCatalog: runtime.toolSession.listToolCatalog(),
        isReplan: isReplan && !isInitial,
        recoverOutcomes: allToolOutcomes,
        signal: runtime.abortSignal,
        onUserReplyDelta: blocked
          ? undefined
          : (text) => {
              runtime.onEvent?.({ type: 'delta', text });
            },
      });
    throwIfAgentRequestAborted(runtime.abortSignal);

    if (plannerOutput.type === 'response') {
      const questions = normalizeAgentQuestions(plannerOutput.questions);
      // Asking first is fine: only a reply that claims a document exists
      // without create_document succeeding is replaced by a forced create.
      const replyBlocked =
        !state[WORKSPACE_AGENT_STATE_KEYS.libraryChanges] &&
        shouldBlockUngroundedCreateResponse({
          objective,
          outcomes: allToolOutcomes,
          questionCount: questions.length,
        });
      if (replyBlocked) {
        logNodeExitOk(NODE_NAME, state);
        return {
          [WORKSPACE_AGENT_STATE_KEYS.planSteps]: [FORCED_CREATE_DOCUMENT_STEP],
          [WORKSPACE_AGENT_STATE_KEYS.plannerIntent]: 'replan',
        };
      }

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

    logNodeExitOk(NODE_NAME, state);
    return {
      [WORKSPACE_AGENT_STATE_KEYS.planSteps]: [...plannerOutput.steps],
      [WORKSPACE_AGENT_STATE_KEYS.libraryChanges]: Boolean(
        state[WORKSPACE_AGENT_STATE_KEYS.libraryChanges] ||
          (plannerOutput.libraryChanges &&
            runtime.toolSession
              .listToolCatalog()
              .some(({ name }) => name === 'propose_library_changes')),
      ),
      [WORKSPACE_AGENT_STATE_KEYS.plannerIntent]: 'replan',
      [WORKSPACE_AGENT_STATE_KEYS.replanCycle]:
        (state[WORKSPACE_AGENT_STATE_KEYS.replanCycle] ?? 0) +
        (isReplan ? 1 : 0),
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

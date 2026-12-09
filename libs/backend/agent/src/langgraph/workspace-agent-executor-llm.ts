import type { AgentMessageStreamEvent } from '@shared-types';
import type { IAgentToolSession } from '../tools/agent-tool-session';
import type { AgentToolOutcome } from '../runner/agent-chat-fallback';
import {
  buildStepExecutionMessage,
  composeExecutorStepResult,
  type AgentPlanExecutePastStep,
} from '../runner/agent-plan-execute-helpers';
import {
  AgentChatRunner,
  type AgentChatRunnerResult,
} from '../runner/agent-chat-runner';

export interface IRunWorkspaceExecutorStepInput {
  userId: string;
  systemPrompt: string;
  objective: string;
  step: string;
  pastSteps: AgentPlanExecutePastStep[];
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  toolSession: IAgentToolSession;
  onEvent?: (event: AgentMessageStreamEvent) => void;
  signal?: AbortSignal;
}

export interface IFormatExecutorPastStepInput {
  step: string;
  text: string;
  toolOutcomes: AgentToolOutcome[];
}

export async function runWorkspaceExecutorStep(
  input: IRunWorkspaceExecutorStepInput,
): Promise<AgentChatRunnerResult> {
  const stepMessage = buildStepExecutionMessage({
    objective: input.objective,
    step: input.step,
    pastSteps: input.pastSteps,
  });

  return AgentChatRunner.run({
    userId: input.userId,
    systemPrompt: input.systemPrompt,
    userMessage: stepMessage,
    history: input.history,
    toolSession: input.toolSession,
    generationKind: 'agentExecutor',
    maxToolRounds: 4,
    emitDeltas: false,
    onEvent: input.onEvent,
    signal: input.signal,
  });
}

export function formatExecutorPastStep(
  input: IFormatExecutorPastStepInput,
): AgentPlanExecutePastStep {
  return {
    step: input.step,
    result: composeExecutorStepResult(input.text, input.toolOutcomes),
  };
}

import type { IAgentThreadMessage } from '@shared-types';
import type { AgentToolOutcome } from './agent-chat-fallback';
import {
  countDocumentSubmissions,
  getRequestedDocumentCount,
} from './agent-plan-execute-helpers';

const RETRY_REQUEST = /^(?:please\s+)?(?:retry|try again)(?:\s+please)?[.!]?$/i;

export interface AgentHistoryAction {
  kind: string;
  summary: string;
  entityId?: string;
  jobId?: string;
}

export function documentCreationOutcomes(
  actions: AgentHistoryAction[],
): AgentToolOutcome[] {
  return actions.flatMap((action) => {
    if (
      !action.entityId ||
      (action.kind !== 'create_document' && action.kind !== 'create_directory')
    ) {
      return [];
    }
    return [
      {
        name: action.kind,
        ok: true,
        result: { id: action.entityId, summary: action.summary },
      },
    ];
  });
}

interface IDocumentCreationRetry {
  originalRequest: IAgentThreadMessage;
  priorOutcomes: AgentToolOutcome[];
}

export function resolveDocumentCreationRetry(
  request: string,
  history: IAgentThreadMessage[],
): IDocumentCreationRetry | undefined {
  if (!RETRY_REQUEST.test(request.trim())) return undefined;

  let priorOutcomes: AgentToolOutcome[] = [];
  for (let index = history.length - 1; index > 0; index -= 2) {
    const reply = history[index];
    const originalRequest = history[index - 1];
    if (
      reply.role !== 'assistant' ||
      originalRequest.role !== 'user' ||
      (reply.turnId && reply.turnId !== originalRequest.turnId) ||
      reply.questions?.length ||
      originalRequest.agentPrompt
    ) {
      return undefined;
    }

    priorOutcomes = documentCreationOutcomes(
      reply.executedActions ?? [],
    ).concat(priorOutcomes);
    if (RETRY_REQUEST.test(originalRequest.content.trim())) continue;

    if (
      countDocumentSubmissions(priorOutcomes) <
      getRequestedDocumentCount(originalRequest.content)
    ) {
      return { originalRequest, priorOutcomes };
    }
    return undefined;
  }
  return undefined;
}

export function withExecutedActionContext(
  content: string,
  actions?: AgentHistoryAction[],
): string {
  if (!actions || actions.length === 0) {
    return content;
  }

  const lines = actions.map((action) => {
    const parts = [action.kind];
    if (action.entityId) {
      parts.push(`id=${action.entityId}`);
    }
    if (action.jobId) {
      parts.push(`jobId=${action.jobId}`);
    }
    parts.push(action.summary);
    return `- ${parts.join(' ')}`;
  });

  return `${content}\n\n[Executed actions]\n${lines.join('\n')}`;
}

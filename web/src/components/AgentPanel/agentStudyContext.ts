import type { IStudyContext } from '@studyforge/client-data';
import type { AgentPromptContext } from '@shared-types';

/** Chat time goes to the folder or document the chat is about, when it has one. */
export function agentStudyContext(
  prompt: AgentPromptContext | undefined,
): IStudyContext {
  if (!prompt) return { surface: 'chat' };
  if (prompt.type === 'document')
    return {
      surface: 'chat',
      artifactType: 'document',
      artifactId: prompt.documentId,
      directoryId: prompt.directoryId,
    };
  if ('directoryId' in prompt && prompt.directoryId)
    return { surface: 'chat', directoryId: prompt.directoryId };
  return { surface: 'chat' };
}

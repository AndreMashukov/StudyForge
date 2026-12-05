import type { RefObject } from 'react';
import type { IAgentPromptSlashMenu } from './hooks/useAgentPromptSlashMenu';
import type { IAgentLocationContext } from './useAgentLocationContext';

export interface IAgentComposer {
  input: string;
  menu: IAgentPromptSlashMenu;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  locationContext: IAgentLocationContext | null;
  contextDismissed: boolean;
  onRemoveContext: () => void;
  onRestoreContext: () => void;
  onSend: () => void;
  onStop: () => void;
  isWorking: boolean;
  canStop: boolean;
  canSend: boolean;
  isStopping: boolean;
  promptsEnabled: boolean;
  libraryProposalsEnabled: boolean;
  answeringQuestion: boolean;
}

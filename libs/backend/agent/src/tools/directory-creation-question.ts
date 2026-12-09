import {
  AGENT_QUESTION_LIMITS,
  formatAgentQuestionAnswers,
  type AgentQuestion,
  type IAgentThreadMessage,
} from '@shared-types';

const QUESTION_ID = 'directory-creation-destination';
const ROOT_OPTION = 'Library root';

export interface IDirectoryCreationAnswer {
  question: string;
  destination: 'viewed' | 'root';
  originalRequest: IAgentThreadMessage;
  questionMessage: IAgentThreadMessage;
}

export function directoryCreationQuestionText(name: string): string {
  const prefix = 'Where should I create “';
  const suffix = '”?';
  const maxNameLength =
    AGENT_QUESTION_LIMITS.maxQuestionChars - prefix.length - suffix.length;
  return prefix + name.slice(0, maxNameLength) + suffix;
}

export class DirectoryCreationQuestionRequired extends Error {
  readonly question: AgentQuestion;

  constructor(name: string, viewedDirectory: string) {
    super('Choose where the new folder should go.');
    const inside = `Inside ${viewedDirectory}`;
    this.question = {
      id: QUESTION_ID,
      header: 'Destination',
      question: directoryCreationQuestionText(name),
      options: [
        {
          label: inside.slice(0, AGENT_QUESTION_LIMITS.maxOptionLabelChars),
          recommended: true,
        },
        { label: ROOT_OPTION },
      ],
      allowOther: false,
    };
  }
}

export function resolveDirectoryCreationAnswer(
  message: string,
  history: IAgentThreadMessage[],
): IDirectoryCreationAnswer | undefined {
  const questionMessage = history.at(-1);
  if (questionMessage?.role !== 'assistant' || !questionMessage.turnId) return;

  const question = questionMessage.questions?.find(
    (entry) => entry.id === QUESTION_ID,
  );
  if (!question) return;

  const [inside, root] = question.options;
  if (!inside || root?.label !== ROOT_OPTION) return;

  const formatted = (answer: string | null) =>
    formatAgentQuestionAnswers([{ question, answer }]);
  const submitted = message.trim();
  const selectedRoot = submitted === formatted(root.label);
  if (
    !selectedRoot &&
    submitted !== formatted(inside.label) &&
    submitted !== formatted(null)
  ) {
    return;
  }

  const originalRequest = history.find(
    (entry) => entry.role === 'user' && entry.turnId === questionMessage.turnId,
  );
  if (!originalRequest) return;

  return {
    question: question.question,
    destination: selectedRoot ? 'root' : 'viewed',
    originalRequest,
    questionMessage,
  };
}

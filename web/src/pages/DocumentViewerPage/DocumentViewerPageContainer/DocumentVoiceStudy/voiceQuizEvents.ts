import { z } from 'zod';
import {
  DOCUMENT_VOICE_QUIZ_PROGRESS_TOOL,
  DOCUMENT_VOICE_QUIZ_START_TOOL,
  documentVoiceQuizProgressSchema,
  type DocumentVoiceQuizAnswer,
} from '@shared-types';

interface IVoiceQuizEvent {
  answers: DocumentVoiceQuizAnswer[];
}

const toolCallsSchema = z.object({
  type: z.literal('tool-calls'),
  toolCallList: z.array(z.unknown()),
});

const toolCallSchema = z.object({
  function: z.object({ name: z.string(), arguments: z.unknown() }),
});

function readArguments(args: unknown): unknown {
  if (typeof args !== 'string') return args;
  try {
    return JSON.parse(args);
  } catch {
    return undefined;
  }
}

export function readVoiceQuizEvents(message: unknown) {
  const { data } = toolCallsSchema.safeParse(message);
  return (data?.toolCallList ?? []).flatMap<IVoiceQuizEvent>((item) => {
    const tool = toolCallSchema.safeParse(item).data?.function;
    if (tool?.name === DOCUMENT_VOICE_QUIZ_START_TOOL) return [{ answers: [] }];
    if (tool?.name !== DOCUMENT_VOICE_QUIZ_PROGRESS_TOOL) return [];

    const { data: progress } = documentVoiceQuizProgressSchema.safeParse(
      readArguments(tool.arguments),
    );
    return progress ? [progress] : [];
  });
}

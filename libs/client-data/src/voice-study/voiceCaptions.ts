export interface IVoiceCaption {
  role: 'user' | 'assistant';
  transcript: string;
}

export function readFinalCaption(message: unknown): IVoiceCaption | null {
  if (
    typeof message !== 'object' ||
    message === null ||
    !('type' in message) ||
    message.type !== 'transcript' ||
    !('transcriptType' in message) ||
    message.transcriptType !== 'final' ||
    !('role' in message) ||
    (message.role !== 'user' && message.role !== 'assistant') ||
    !('transcript' in message) ||
    typeof message.transcript !== 'string' ||
    !message.transcript.trim()
  ) {
    return null;
  }
  return { role: message.role, transcript: message.transcript };
}

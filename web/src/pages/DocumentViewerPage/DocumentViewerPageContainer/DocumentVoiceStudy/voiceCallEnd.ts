import { z } from 'zod';

const endedStatusSchema = z.object({
  type: z.literal('status-update'),
  status: z.literal('ended'),
  endedReason: z.string().nullish(),
  call: z.object({ endedReason: z.string().nullish() }).nullish(),
});

const closedRoomErrorSchema = z.object({
  type: z.literal('daily-error'),
  error: z.object({
    errorMsg: z.literal('Meeting has ended'),
    error: z.object({ type: z.literal('ejected') }),
  }),
});

interface IVoiceCallEndFeedback {
  notice?: string;
  error?: string;
}

export function readVoiceCallEnd(message: unknown) {
  const { data } = endedStatusSchema.safeParse(message);
  if (!data) return;
  return { reason: data.endedReason ?? data.call?.endedReason ?? undefined };
}

export function isClosedVoiceRoomError(error: unknown): boolean {
  return closedRoomErrorSchema.safeParse(error).success;
}

export function describeVoiceCallEnd(reason?: string): IVoiceCallEndFeedback {
  switch (reason) {
    case 'exceeded-max-duration':
      return {
        notice:
          'Voice Study reached its time limit. You can start another conversation.',
      };
    case 'silence-timed-out':
      return { notice: 'The conversation ended after a period of silence.' };
    case 'customer-did-not-give-microphone-permission':
    case 'call.in-progress.error-assistant-did-not-receive-customer-audio':
      return {
        error:
          'Voice Study didn’t receive microphone audio. Check your microphone settings and try again.',
      };
    case undefined:
    case 'customer-ended-call':
    case 'assistant-ended-call':
    case 'assistant-ended-call-after-message-spoken':
    case 'assistant-said-end-call-phrase':
    case 'manually-canceled':
      return {};
    default:
      return { error: 'Voice Study ended unexpectedly. Try again.' };
  }
}

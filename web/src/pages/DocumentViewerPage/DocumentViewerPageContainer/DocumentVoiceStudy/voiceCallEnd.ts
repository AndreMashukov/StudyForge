import { z } from 'zod';

const closedRoomErrorSchema = z.object({
  type: z.literal('daily-error'),
  error: z.object({
    errorMsg: z.literal('Meeting has ended'),
    error: z.object({ type: z.literal('ejected') }),
  }),
});

export function isClosedVoiceRoomError(error: unknown): boolean {
  return closedRoomErrorSchema.safeParse(error).success;
}

import {
  SCRATCH_PAD_QUESTION_CHANGED_CODE,
  SPOKEN_ANSWER_TOO_LONG_CODE,
} from '@shared-types';
import type { ISpokenAnswerFailure } from '@studyforge/client-data/scratch-pad/spokenAnswerController';

export const SPOKEN_ANSWER_PLAN_NOTE =
  'Speaking your answer is included in paid plans.';

function readCallableError(error: unknown): {
  code?: unknown;
  message?: unknown;
  reason?: unknown;
} {
  if (typeof error !== 'object' || error === null) return {};
  const details = 'details' in error ? error.details : undefined;
  return {
    code: 'code' in error ? error.code : undefined,
    message: 'message' in error ? error.message : undefined,
    reason:
      typeof details === 'object' && details !== null && 'code' in details
        ? details.code
        : undefined,
  };
}

export function describeTranscribeError(error: unknown): ISpokenAnswerFailure {
  const { code, message, reason } = readCallableError(error);
  if (reason === 'FEATURE_DISABLED') {
    return { message: SPOKEN_ANSWER_PLAN_NOTE, canRetry: false };
  }
  if (typeof message === 'string') {
    if (
      reason === SCRATCH_PAD_QUESTION_CHANGED_CODE ||
      reason === SPOKEN_ANSWER_TOO_LONG_CODE
    ) {
      return { message, canRetry: false };
    }
    // Speaking costs no credits, so this is the request limit.
    if (code === 'functions/resource-exhausted') {
      return { message, canRetry: true };
    }
  }
  return {
    message: 'Couldn’t write down your answer. Your recording is still here.',
    canRetry: true,
  };
}

import {
  SCRATCH_PAD_QUESTION_CHANGED_CODE,
  SPOKEN_ANSWER_TOO_LONG_CODE,
} from '@shared-types';

/** Reads `data` from an RTK Query error raised by the callable base query. */
function readErrorData(error: unknown): { code?: unknown; message?: unknown } {
  return typeof error === 'object' &&
    error !== null &&
    'data' in error &&
    typeof error.data === 'object' &&
    error.data !== null
    ? error.data
    : {};
}

export function isScratchPadQuestionChangedError(error: unknown): boolean {
  return readErrorData(error).code === SCRATCH_PAD_QUESTION_CHANGED_CODE;
}

/** A plan, length or rate limit refusal. Only waiting out a rate limit can help. */
export function readScratchPadRefusal(
  error: unknown,
): { message: string; canRetry: boolean } | null {
  const { code, message } = readErrorData(error);
  if (typeof message !== 'string') return null;
  if (code === 'FEATURE_DISABLED' || code === SPOKEN_ANSWER_TOO_LONG_CODE) {
    return { message, canRetry: false };
  }
  if (code === 'functions/resource-exhausted') {
    return { message, canRetry: true };
  }
  return null;
}

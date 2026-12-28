/**
 * The model call went through, but the answer holds no text. Usually a
 * reasoning model used its whole output budget on thinking, so another try can
 * succeed. Credit, network and routing failures are not of this type.
 */
export class LlmEmptyResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmEmptyResponseError';
  }
}

export function isLlmEmptyResponseError(
  error: unknown,
): error is LlmEmptyResponseError {
  return error instanceof LlmEmptyResponseError;
}

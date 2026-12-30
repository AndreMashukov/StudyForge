/** A provider hit its output token limit, so its text may be incomplete. */
export class LlmTruncatedResponseError extends Error {
  constructor(readonly finishReason: string, message?: string) {
    super(message ?? `Model response truncated (finish_reason=${finishReason})`);
    this.name = 'LlmTruncatedResponseError';
  }
}

export function assertLlmResponseNotTruncated(finishReason?: string): void {
  const reason = finishReason?.toLowerCase();
  if (finishReason && (reason === 'max_tokens' || reason === 'length')) {
    throw new LlmTruncatedResponseError(finishReason);
  }
}

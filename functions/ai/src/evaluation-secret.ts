import { defineSecret } from 'firebase-functions/params';

/** The OpenRouter key of the evaluation account, which generation does not use. */
export const evaluationApiKey = defineSecret(
  'ARTIFACT_EVALUATION_OPENROUTER_API_KEY',
);

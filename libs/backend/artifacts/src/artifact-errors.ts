export class ArtifactAgentPipelineFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArtifactAgentPipelineFailedError';
  }
}

export const DIAGRAM_QUIZ_VERIFICATION_FAILURE_MESSAGE =
  'The generated diagram quiz could not be verified against the source. Please try again.';

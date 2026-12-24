import type { DiagramQuizQuestion } from '@shared-types';
import type { DiagramQuizGenerationResponse } from '@study-forge/backend-llm/llm';

export const DIAGRAM_QUIZ_DEFINITION_VERSION = 'diagram-quiz-v3';

export interface IDiagramQuizDraft extends DiagramQuizGenerationResponse {
  questions: DiagramQuizQuestion[];
}

export interface IDiagramQuizJobPayload {
  diagramQuizName?: string;
  externalApi?: boolean;
}

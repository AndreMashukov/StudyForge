import { Annotation } from '@langchain/langgraph';
import type { IArtifactAgentDiagnostics } from '@shared-types';
import { ARTIFACT_PIPELINE_STATE_KEYS } from '@study-forge/backend-artifacts/artifact-pipeline-state-keys';
import type { DocumentPlan } from './document-agent-llm';
import type { DocumentAgentContext } from './document-agent-runner';
import type { ValidationReport } from '../document-html/types';

export const DocumentAgentStateAnnotation = Annotation.Root({
  [ARTIFACT_PIPELINE_STATE_KEYS.context]: Annotation<DocumentAgentContext>(),
  [ARTIFACT_PIPELINE_STATE_KEYS.diagnostics]: Annotation<IArtifactAgentDiagnostics>(),
  [ARTIFACT_PIPELINE_STATE_KEYS.draft]: Annotation<string>(),
  [ARTIFACT_PIPELINE_STATE_KEYS.generationModel]: Annotation<string | undefined>(),
  [ARTIFACT_PIPELINE_STATE_KEYS.criticResult]: Annotation<{
    passed: boolean;
    findings: string;
  } | undefined>(),
  [ARTIFACT_PIPELINE_STATE_KEYS.outcome]: Annotation<'completed' | 'failed' | undefined>(),
  [ARTIFACT_PIPELINE_STATE_KEYS.failureMessage]: Annotation<string | undefined>(),
  documentPlan: Annotation<DocumentPlan | undefined>(),
  validationReport: Annotation<ValidationReport | undefined>(),
  repairCount: Annotation<number>(),
  refinementCount: Annotation<number>(),
  refinementSkipped: Annotation<boolean>(),
});

export type DocumentAgentState = typeof DocumentAgentStateAnnotation.State;

export function createInitialDocumentAgentState(
  context: DocumentAgentContext,
  diagnostics: IArtifactAgentDiagnostics,
): Partial<DocumentAgentState> {
  return {
    [ARTIFACT_PIPELINE_STATE_KEYS.context]: context,
    [ARTIFACT_PIPELINE_STATE_KEYS.diagnostics]: diagnostics,
    [ARTIFACT_PIPELINE_STATE_KEYS.draft]: '',
    repairCount: 0,
    refinementCount: 0,
    refinementSkipped: false,
  };
}

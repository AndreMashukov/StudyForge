import { END, START, StateGraph } from '@langchain/langgraph';
import { ARTIFACT_PIPELINE_STATE_KEYS as KEYS } from '@study-forge/backend-artifacts/artifact-pipeline-state-keys';
import { DocumentAgentStateAnnotation, type DocumentAgentState } from './document-agent-state';
import {
  criticNode,
  finalizeNode,
  generateNode,
  logDocumentNode,
  planNode,
  refineNode,
  repairNode,
  validateNode,
} from './document-agent-nodes';

export const MAX_REPAIR_ITERATIONS = 2;
export const MAX_REFINEMENT_ITERATIONS = 2;
export const DOCUMENT_PIPELINE_RECURSION_LIMIT =
  2 * MAX_REPAIR_ITERATIONS + 3 * MAX_REFINEMENT_ITERATIONS + 8;

export function routeStart(state: DocumentAgentState): 'generate' | 'plan' {
  return state[KEYS.context].isIngest ? 'generate' : 'plan';
}

export function routeAfterValidation(state: DocumentAgentState): 'repair' | 'critic' | 'finalize' {
  if (state[KEYS.outcome] === 'failed') return 'finalize';
  if (!state.validationReport) return 'finalize';
  if (!state.validationReport.passed) {
    // A refinement can also introduce invalid HTML. Reuse the remaining repair
    // budget before returning to the critic or attempting finalization.
    return state.repairCount < MAX_REPAIR_ITERATIONS ? 'repair' : 'finalize';
  }
  return state[KEYS.context].isIngest || state[KEYS.context].rules.length === 0
    ? 'finalize'
    : 'critic';
}

export function routeAfterCritic(state: DocumentAgentState): 'refine' | 'finalize' {
  const critic = state[KEYS.criticResult];
  return state[KEYS.outcome] === 'failed' || !critic || critic.passed ||
    !critic.findings.trim() || state.refinementCount >= MAX_REFINEMENT_ITERATIONS
    ? 'finalize'
    : 'refine';
}

export function routeAfterRefinement(state: DocumentAgentState): 'validate' | 'finalize' {
  return state[KEYS.outcome] === 'failed' || state.refinementSkipped
    ? 'finalize'
    : 'validate';
}

export const documentAgentGraph = new StateGraph(DocumentAgentStateAnnotation)
  .addNode('plan', logDocumentNode('plan', planNode))
  .addNode('generate', logDocumentNode('generate', generateNode))
  .addNode('validate', logDocumentNode('validate', validateNode))
  .addNode('repair', logDocumentNode('repair', repairNode))
  .addNode('critic', logDocumentNode('critic', criticNode))
  .addNode('refine', logDocumentNode('refine', refineNode))
  .addNode('finalize', logDocumentNode('finalize', finalizeNode))
  .addConditionalEdges(START, routeStart, ['plan', 'generate'])
  .addEdge('plan', 'generate')
  .addEdge('generate', 'validate')
  .addConditionalEdges('validate', routeAfterValidation, ['repair', 'critic', 'finalize'])
  .addEdge('repair', 'validate')
  .addConditionalEdges('critic', routeAfterCritic, ['refine', 'finalize'])
  .addConditionalEdges('refine', routeAfterRefinement, ['validate', 'finalize'])
  .addEdge('finalize', END)
  .compile();

import { END, START, StateGraph } from '@langchain/langgraph';
import type { BaseCheckpointSaver } from '@langchain/langgraph-checkpoint';
import { WorkspaceAgentStateAnnotation } from './workspace-agent-state';
import { WORKSPACE_AGENT_STATE_KEYS } from './workspace-agent-state-keys';
import { plannerNode } from './nodes/planner-node';
import { executorNode } from './nodes/executor-node';
import {
  routeAfterPlanner,
  WORKSPACE_AGENT_NODE_NAMES,
} from './route-after-planner';

export function buildWorkspaceAgentGraph(
  checkpointer?: BaseCheckpointSaver,
) {
  const graph = new StateGraph(WorkspaceAgentStateAnnotation)
    .addNode(WORKSPACE_AGENT_NODE_NAMES.planner, plannerNode)
    .addNode(WORKSPACE_AGENT_NODE_NAMES.executor, executorNode)
    .addEdge(START, WORKSPACE_AGENT_NODE_NAMES.planner)
    .addConditionalEdges(
      WORKSPACE_AGENT_NODE_NAMES.planner,
      routeAfterPlanner,
      {
        [WORKSPACE_AGENT_NODE_NAMES.executor]:
          WORKSPACE_AGENT_NODE_NAMES.executor,
        [WORKSPACE_AGENT_NODE_NAMES.planner]:
          WORKSPACE_AGENT_NODE_NAMES.planner,
        [END]: END,
      },
    )
    .addConditionalEdges(
      WORKSPACE_AGENT_NODE_NAMES.executor,
      (state) =>
        state[WORKSPACE_AGENT_STATE_KEYS.plannerIntent] === 'complete'
          ? END
          : WORKSPACE_AGENT_NODE_NAMES.planner,
      {
        [WORKSPACE_AGENT_NODE_NAMES.planner]:
          WORKSPACE_AGENT_NODE_NAMES.planner,
        [END]: END,
      },
    );

  return checkpointer ? graph.compile({ checkpointer }) : graph.compile();
}

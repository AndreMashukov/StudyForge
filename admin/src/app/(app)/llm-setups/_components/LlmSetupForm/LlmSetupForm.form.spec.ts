import { describe, expect, it } from 'vitest';
import {
  ALL_GENERATION_KINDS,
  GENERATION_KIND_METADATA,
  type IGenerationRoutes,
} from '@shared-types';
import {
  formatWorkflowOptionLabel,
  generationRoutesToFormValues,
  llmSetupFormSchema,
  getSupportedWorkflowOptions,
  getWorkflowHelpText,
} from './LlmSetupForm.form';

describe('workspace agent workflow labels', () => {
  it('exposes agentic workflow for directoryAgent', () => {
    expect(getSupportedWorkflowOptions('directoryAgent')).toEqual([
      'direct',
      'agentic',
    ]);
  });

  it('labels direct as ADK and agentic as Plan-Execute', () => {
    expect(formatWorkflowOptionLabel('directoryAgent', 'direct')).toBe('ADK');
    expect(formatWorkflowOptionLabel('directoryAgent', 'agentic')).toBe(
      'Plan-Execute',
    );
  });

  it('documents planner and executor routing', () => {
    expect(getWorkflowHelpText('directoryAgent')).toContain('directoryAgent');
    expect(getWorkflowHelpText('directoryAgent')).toContain('agentExecutor');
  });
});

describe('diagram quiz critic route', () => {
  const routes = Object.fromEntries(
    ALL_GENERATION_KINDS.map((kind) => [
      kind,
      {
        connectionId: 'base-provider',
        model: 'base-model',
        modality: GENERATION_KIND_METADATA[kind].requiredModality,
        workflow: GENERATION_KIND_METADATA[kind].defaultWorkflow,
      },
    ]),
  ) as IGenerationRoutes;

  it('defaults to inheritance when an existing setup has no override', () => {
    const values = generationRoutesToFormValues('Legacy', undefined, routes);
    expect(
      llmSetupFormSchema.parse(values).diagramQuizCriticRoute.enabled,
    ).toBe(false);
  });

  it('loads the saved override and requires a connection and model when enabled', () => {
    const critic = { connectionId: 'critic-provider', model: 'critic-model' };
    const values = generationRoutesToFormValues(
      'Custom critic',
      undefined,
      routes,
      critic,
    );
    expect(llmSetupFormSchema.parse(values).diagramQuizCriticRoute).toEqual({
      enabled: true,
      ...critic,
    });
    expect(
      llmSetupFormSchema.safeParse({
        ...values,
        diagramQuizCriticRoute: { enabled: true, connectionId: '', model: '' },
      }).success,
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  ALL_GENERATION_KINDS,
  GENERATION_KIND_METADATA,
  type IGenerationRoutes,
  type IProviderConnectionCatalogEntry,
} from '@shared-types';
import {
  formatWorkflowOptionLabel,
  generationRoutesToFormValues,
  getGenerationKindProblem,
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

describe('generation kind problems', () => {
  const provider: IProviderConnectionCatalogEntry = {
    id: 'base-provider',
    providerKind: 'together',
    label: 'Base provider',
    apiKeyConfigured: true,
    supportedModalities: ['text'],
    availableModels: [
      { id: 'base-model', label: 'Base', supportedModalities: ['text'] },
      { id: 'image-model', label: 'Image', supportedModalities: ['image'] },
    ],
  };
  const form = (model = 'base-model') =>
    generationRoutesToFormValues('Setup', undefined, {
      ...routes,
      quiz: { ...routes.quiz, model },
    });

  it('accepts a route whose provider offers the model', () => {
    expect(
      getGenerationKindProblem('quiz', form(), [provider]),
    ).toBeUndefined();
  });

  it.each([
    ['Needs configuration', ' ', provider],
    [
      'Provider connection not found',
      'base-model',
      { ...provider, id: 'other' },
    ],
    [
      'Provider does not support text',
      'base-model',
      { ...provider, supportedModalities: ['image' as const] },
    ],
    [
      'Provider credentials missing',
      'base-model',
      { ...provider, apiKeyConfigured: false },
    ],
    [
      'Provider models not synced',
      'base-model',
      { ...provider, availableModels: [] },
    ],
    ['Model not in provider catalog', 'removed-model', provider],
    ['Model not in provider catalog', 'image-model', provider],
  ])('reports "%s" for model "%s"', (problem, model, connection) => {
    expect(getGenerationKindProblem('quiz', form(model), [connection])).toBe(
      problem,
    );
  });

  it('includes the critic of diagram quizzes only while it is enabled', () => {
    const critic = { connectionId: 'removed-provider', model: 'critic-model' };
    const values = generationRoutesToFormValues('Setup', '', routes, critic);
    expect(getGenerationKindProblem('diagramQuiz', values, [provider])).toBe(
      'Critic: Provider connection not found',
    );
    expect(
      getGenerationKindProblem('quiz', values, [provider]),
    ).toBeUndefined();
    values.diagramQuizCriticRoute.enabled = false;
    expect(
      getGenerationKindProblem('diagramQuiz', values, [provider]),
    ).toBeUndefined();
  });
});

describe('diagram quiz critic route', () => {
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

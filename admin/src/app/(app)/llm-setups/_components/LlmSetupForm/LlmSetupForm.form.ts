import type {
  GenerationKind,
  GenerationWorkflow,
  IGenerationRoute,
  IGenerationRoutes,
  ILlmModalityRoute,
  IProviderConnectionCatalogEntry,
  LlmModality,
} from '@shared-types';
import {
  ADMIN_CONFIGURABLE_GENERATION_KINDS,
  GENERATION_KIND_METADATA,
  isGenerationWorkflow,
  llmModalityRouteSchema,
} from '@shared-types';
import { z } from 'zod';
import { isModelInCatalogForModality } from '@admin/domain/provider-model-catalog/ui';

const generationRouteFormEntrySchema = z.object({
  connectionId: z.string().trim().min(1, 'Provider connection is required'),
  model: z.string().trim().min(1, 'Model is required'),
  workflow: z.enum(['direct', 'directWithRepair', 'agentic']),
  /** Prebuilt voice; only speech routes (document narration) show and save it. */
  voice: z.string().trim().max(64).optional(),
});

const generationRoutesShape = Object.fromEntries(
  ADMIN_CONFIGURABLE_GENERATION_KINDS.map((kind) => [
    kind,
    generationRouteFormEntrySchema,
  ]),
) as Record<GenerationKind, typeof generationRouteFormEntrySchema>;

const diagramQuizCriticFormSchema = z.discriminatedUnion('enabled', [
  z.object({
    enabled: z.literal(false),
    connectionId: z.string(),
    model: z.string(),
  }),
  llmModalityRouteSchema.extend({ enabled: z.literal(true) }),
]);

export const llmSetupFormSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  description: z.string().optional(),
  generationRoutes: z.object(generationRoutesShape),
  diagramQuizCriticRoute: diagramQuizCriticFormSchema,
});

export type ILlmSetupFormValues = z.infer<typeof llmSetupFormSchema>;

export type IAdminConfigurableGenerationKind = GenerationKind;

export function createEmptyGenerationRouteFormValues(): Record<
  IAdminConfigurableGenerationKind,
  {
    connectionId: string;
    model: string;
    workflow: GenerationWorkflow;
    voice?: string;
  }
> {
  const routes = {} as Record<
    IAdminConfigurableGenerationKind,
    {
      connectionId: string;
      model: string;
      workflow: GenerationWorkflow;
      voice?: string;
    }
  >;

  for (const kind of ADMIN_CONFIGURABLE_GENERATION_KINDS) {
    routes[kind] = {
      connectionId: '',
      model: '',
      workflow: GENERATION_KIND_METADATA[kind].defaultWorkflow,
    };
  }

  return routes;
}

export function toGenerationRoute(
  kind: GenerationKind,
  entry: ILlmSetupFormValues['generationRoutes'][GenerationKind],
): IGenerationRoute {
  const metadata = GENERATION_KIND_METADATA[kind];
  const voice = entry.voice?.trim();
  return {
    connectionId: entry.connectionId.trim(),
    model: entry.model.trim(),
    modality: metadata.requiredModality,
    workflow: entry.workflow,
    ...(metadata.requiredModality === 'speech' && voice ? { voice } : {}),
  };
}

export function toGenerationRoutes(
  values: ILlmSetupFormValues,
): IGenerationRoutes {
  const routes = {} as IGenerationRoutes;

  for (const kind of ADMIN_CONFIGURABLE_GENERATION_KINDS) {
    routes[kind] = toGenerationRoute(kind, values.generationRoutes[kind]);
  }

  return routes;
}

export function generationRoutesToFormValues(
  name: string,
  description: string | undefined,
  generationRoutes: IGenerationRoutes,
  diagramQuizCriticRoute?: ILlmModalityRoute,
): ILlmSetupFormValues {
  const routes = createEmptyGenerationRouteFormValues();

  for (const kind of ADMIN_CONFIGURABLE_GENERATION_KINDS) {
    const route = generationRoutes[kind];
    if (!route) {
      continue;
    }
    routes[kind] = {
      connectionId: route.connectionId,
      model: route.model,
      workflow: route.workflow,
      ...(route.voice ? { voice: route.voice } : {}),
    };
  }

  return {
    name,
    description: description ?? '',
    generationRoutes: routes,
    diagramQuizCriticRoute: diagramQuizCriticRoute
      ? { enabled: true, ...diagramQuizCriticRoute }
      : { enabled: false, connectionId: '', model: '' },
  };
}

export function filterConnectionsForModality(
  connections: IProviderConnectionCatalogEntry[],
  modality: LlmModality,
): IProviderConnectionCatalogEntry[] {
  return connections.filter((connection) =>
    connection.supportedModalities.includes(modality),
  );
}

/** Why a route may not work. The server checks saved setups the same way in `buildProviderWarnings`. */
function getRouteProblem(
  { connectionId, model }: ILlmModalityRoute,
  modality: LlmModality,
  connections: IProviderConnectionCatalogEntry[],
): string | undefined {
  if (!connectionId.trim() || !model.trim()) {
    return 'Needs configuration';
  }

  const connection = connections.find((entry) => entry.id === connectionId);
  if (!connection) {
    return 'Provider connection not found';
  }

  if (!connection.supportedModalities.includes(modality)) {
    return `Provider does not support ${modality}`;
  }

  if (!connection.apiKeyConfigured) {
    return 'Provider credentials missing';
  }

  if (connection.availableModels.length === 0) {
    return 'Provider models not synced';
  }

  return isModelInCatalogForModality(
    connection.availableModels,
    model,
    modality,
  )
    ? undefined
    : 'Model not in provider catalog';
}

/** The first problem of a generation kind. Diagram quizzes include their separate critic. */
export function getGenerationKindProblem(
  kind: IAdminConfigurableGenerationKind,
  {
    generationRoutes,
    diagramQuizCriticRoute: critic,
  }: Pick<ILlmSetupFormValues, 'generationRoutes' | 'diagramQuizCriticRoute'>,
  connections: IProviderConnectionCatalogEntry[],
): string | undefined {
  const problem = getRouteProblem(
    generationRoutes[kind],
    GENERATION_KIND_METADATA[kind].requiredModality,
    connections,
  );
  if (problem || kind !== 'diagramQuiz' || !critic.enabled) {
    return problem;
  }

  const criticProblem = getRouteProblem(critic, 'text', connections);
  return criticProblem && `Critic: ${criticProblem}`;
}

export function getGenerationKindGroups(): Array<{
  id: 'production' | 'interactive' | 'slideDeck';
  label: string;
  kinds: IAdminConfigurableGenerationKind[];
}> {
  return [
    {
      id: 'production',
      label: 'Production generation',
      kinds: ADMIN_CONFIGURABLE_GENERATION_KINDS.filter(
        (kind) => GENERATION_KIND_METADATA[kind].group === 'production',
      ),
    },
    {
      id: 'interactive',
      label: 'Interactive',
      kinds: ADMIN_CONFIGURABLE_GENERATION_KINDS.filter(
        (kind) => GENERATION_KIND_METADATA[kind].group === 'interactive',
      ),
    },
    {
      id: 'slideDeck',
      label: 'Slide deck',
      kinds: ADMIN_CONFIGURABLE_GENERATION_KINDS.filter(
        (kind) => GENERATION_KIND_METADATA[kind].group === 'slideDeck',
      ),
    },
  ];
}

export function getSupportedWorkflowOptions(
  kind: GenerationKind,
): GenerationWorkflow[] {
  return GENERATION_KIND_METADATA[kind].supportedWorkflows;
}

export function isWorkflowOptionDisabled(
  kind: GenerationKind,
  workflow: GenerationWorkflow,
): boolean {
  return !GENERATION_KIND_METADATA[kind].supportedWorkflows.includes(workflow);
}

export function parseWorkflowValue(value: string): GenerationWorkflow {
  if (isGenerationWorkflow(value)) {
    return value;
  }

  return 'direct';
}

const DOCUMENT_WORKFLOW_KINDS: ReadonlySet<GenerationKind> = new Set([
  'documentFromPrompt',
  'documentFromScreenshot',
]);

const WORKSPACE_AGENT_WORKFLOW_KINDS: ReadonlySet<GenerationKind> = new Set([
  'directoryAgent',
]);

export function formatWorkflowOptionLabel(
  kind: GenerationKind,
  workflow: GenerationWorkflow,
): string {
  if (WORKSPACE_AGENT_WORKFLOW_KINDS.has(kind)) {
    if (workflow === 'direct') {
      return 'ADK';
    }
    if (workflow === 'agentic') {
      return 'Plan-Execute';
    }
  }

  if (!DOCUMENT_WORKFLOW_KINDS.has(kind)) {
    return workflow;
  }

  if (workflow === 'direct') {
    return 'direct — single-pass HTML (faster)';
  }

  if (workflow === 'directWithRepair') {
    return 'directWithRepair — generate, validate, repair on fail';
  }

  return 'agentic — ADK repair/critic pipeline';
}

/** Speech routes carry a voice setting. */
export function isSpeechGenerationKind(kind: GenerationKind): boolean {
  return GENERATION_KIND_METADATA[kind].requiredModality === 'speech';
}

export function getWorkflowHelpText(kind: GenerationKind): string | null {
  if (kind === 'directoryAgent') {
    return 'ADK runs one tool-capable model loop. Plan-Execute uses the planner model (directoryAgent route) for planning and the executor model (agentExecutor route) for tool steps.';
  }

  if (kind === 'documentFromPrompt') {
    return 'Direct runs one text generation call, validates HTML, then stores. Direct with repair adds one repair pass when validation fails (diagnostics only after repair). Agentic runs plan, draft, repair, and critic/refiner loops (~4+ minutes).';
  }

  if (kind === 'documentFromScreenshot') {
    return 'Direct runs one vision call, validates HTML, then stores. Direct with repair adds one text repair pass when validation fails. Agentic runs the full ADK HTML pipeline.';
  }

  return null;
}

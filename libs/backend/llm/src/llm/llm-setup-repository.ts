import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions';
import type {
  GenerationKind,
  GenerationWorkflow,
  IGenerationRoute,
  IGenerationRoutes,
  ILlmSetup,
  IUserGroup,
  LlmModality,
} from '@shared-types';
import {
  ALL_GENERATION_KINDS,
  backfillMissingGenerationRoute,
  GENERATION_KIND_METADATA,
  isGenerationWorkflow,
  isLlmModality,
  llmModalityRouteSchema,
} from '@shared-types';
import {
  createGenerationRouteNotConfiguredError,
  createLlmSetupNotFoundError,
  createUserGroupNotAssignedError,
  createUserGroupNotFoundError,
} from './llm-routing-error';
import { resolveProviderConnectionRoute } from './provider-connection-resolver';
import type { ResolvedRoute } from './types';

const LLM_SETUPS_COLLECTION = 'llmSetups';
const USER_GROUPS_COLLECTION = 'userGroups';
const USERS_COLLECTION = 'users';

export interface IUserRoutingContext {
  userId: string;
  userGroupId: string;
  group: IUserGroup;
  setup: ILlmSetup;
}

export interface SetupGenerationRouteResolution {
  route: ResolvedRoute;
  providerApiKey?: string;
  userGroupId: string;
  llmSetupId: string;
  kind: GenerationKind;
  workflow: GenerationWorkflow;
  modality: LlmModality;
  /** Prebuilt voice for `speech` routes. */
  voice?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseGenerationRoute(value: unknown): IGenerationRoute | null {
  if (!isRecord(value)) {
    return null;
  }

  const connectionId =
    typeof value.connectionId === 'string' ? value.connectionId.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  const modality = value.modality;
  const workflow = value.workflow;

  if (
    !connectionId ||
    !model ||
    !isLlmModality(modality) ||
    typeof workflow !== 'string' ||
    !isGenerationWorkflow(workflow)
  ) {
    return null;
  }

  const voice = typeof value.voice === 'string' ? value.voice.trim() : '';

  return {
    connectionId,
    model,
    modality,
    workflow,
    ...(voice ? { voice } : {}),
  };
}

function parseGenerationRoutes(value: unknown): IGenerationRoutes | null {
  if (!isRecord(value)) {
    return null;
  }

  const routes = {} as IGenerationRoutes;
  const diagramQuizRoute = parseGenerationRoute(value.diagramQuiz);
  const documentQuestionRoute = parseGenerationRoute(value.documentQuestion);

  for (const kind of ALL_GENERATION_KINDS) {
    let route = parseGenerationRoute(value[kind]);
    route = backfillMissingGenerationRoute(
      kind,
      route,
      diagramQuizRoute,
      Object.prototype.hasOwnProperty.call(value, kind),
      documentQuestionRoute,
    );
    if (!route) {
      return null;
    }
    if (
      kind === 'flashcards' &&
      route.workflow === 'direct' &&
      GENERATION_KIND_METADATA.flashcards.supportedWorkflows.includes('agentic')
    ) {
      route = { ...route, workflow: 'agentic' };
    }
    routes[kind] = route;
  }

  return routes;
}

function parseLlmSetup(
  id: string,
  data: FirebaseFirestore.DocumentData,
): ILlmSetup | null {
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const generationRoutes = parseGenerationRoutes(data.generationRoutes);

  if (!name || !generationRoutes) {
    return null;
  }

  const diagramQuizCriticRoute = llmModalityRouteSchema.safeParse(
    data.diagramQuizCriticRoute,
  ).data;
  return {
    id,
    name,
    description:
      typeof data.description === 'string' ? data.description : undefined,
    generationRoutes,
    ...(diagramQuizCriticRoute ? { diagramQuizCriticRoute } : {}),
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}

function parseUserGroup(
  id: string,
  data: FirebaseFirestore.DocumentData,
): IUserGroup | null {
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const llmSetupId =
    typeof data.llmSetupId === 'string' ? data.llmSetupId.trim() : '';
  const usageLimitsSetupId =
    typeof data.usageLimitsSetupId === 'string'
      ? data.usageLimitsSetupId.trim()
      : '';

  if (!name || !llmSetupId || !usageLimitsSetupId) {
    return null;
  }

  return {
    id,
    name,
    llmSetupId,
    usageLimitsSetupId,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}

export class LlmSetupRepository {
  static async resolveUserRoutingContext(
    userId: string,
  ): Promise<IUserRoutingContext> {
    const userSnapshot = await admin
      .firestore()
      .collection(USERS_COLLECTION)
      .doc(userId)
      .get();
    const userData = userSnapshot.data();
    const userGroupId =
      typeof userData?.userGroupId === 'string'
        ? userData.userGroupId.trim()
        : '';

    if (!userGroupId) {
      throw createUserGroupNotAssignedError(userId);
    }

    const groupSnapshot = await admin
      .firestore()
      .collection(USER_GROUPS_COLLECTION)
      .doc(userGroupId)
      .get();

    if (!groupSnapshot.exists) {
      throw createUserGroupNotFoundError(userId, userGroupId);
    }

    const group = parseUserGroup(groupSnapshot.id, groupSnapshot.data() ?? {});
    if (!group) {
      throw createUserGroupNotFoundError(userId, userGroupId);
    }

    const setupSnapshot = await admin
      .firestore()
      .collection(LLM_SETUPS_COLLECTION)
      .doc(group.llmSetupId)
      .get();

    if (!setupSnapshot.exists) {
      throw createLlmSetupNotFoundError(userId, userGroupId, group.llmSetupId);
    }

    const setup = parseLlmSetup(setupSnapshot.id, setupSnapshot.data() ?? {});
    if (!setup) {
      throw createLlmSetupNotFoundError(userId, userGroupId, group.llmSetupId);
    }

    return {
      userId,
      userGroupId,
      group,
      setup,
    };
  }

  static async resolveGenerationRoute(
    userId: string,
    inheritedKind: GenerationKind,
    useDiagramQuizCriticRoute = false,
  ): Promise<SetupGenerationRouteResolution> {
    const context = await this.resolveUserRoutingContext(userId);
    const criticRoute = useDiagramQuizCriticRoute
      ? context.setup.diagramQuizCriticRoute
      : undefined;
    const kind = criticRoute ? 'diagramQuiz' : inheritedKind;
    let generationRoute = context.setup.generationRoutes[kind];
    if (generationRoute && criticRoute) {
      generationRoute = { ...generationRoute, ...criticRoute };
    }
    const metadata = GENERATION_KIND_METADATA[kind];

    if (
      !generationRoute &&
      (kind === 'directoryAgent' || kind === 'agentExecutor')
    ) {
      generationRoute = context.setup.generationRoutes.directoryScopedAgent;
    }

    if (!generationRoute) {
      throw createGenerationRouteNotConfiguredError(
        userId,
        context.userGroupId,
        context.setup.id,
        kind,
      );
    }

    // Flashcards are agentic-only; coerce legacy direct routes at resolve time.
    if (
      kind === 'flashcards' &&
      generationRoute.workflow === 'direct' &&
      metadata.supportedWorkflows.includes('agentic')
    ) {
      generationRoute = {
        ...generationRoute,
        workflow: 'agentic',
      };
    }

    if (generationRoute.modality !== metadata.requiredModality) {
      throw createGenerationRouteNotConfiguredError(
        userId,
        context.userGroupId,
        context.setup.id,
        kind,
        `Generation route ${kind} has invalid modality ${generationRoute.modality}.`,
      );
    }

    if (!metadata.supportedWorkflows.includes(generationRoute.workflow)) {
      throw createGenerationRouteNotConfiguredError(
        userId,
        context.userGroupId,
        context.setup.id,
        kind,
        `Generation route ${kind} workflow ${generationRoute.workflow} is not supported.`,
      );
    }

    functions.logger.info('Resolving generation route', {
      userId,
      userGroupId: context.userGroupId,
      llmSetupId: context.setup.id,
      kind,
      workflow: generationRoute.workflow,
      modality: generationRoute.modality,
      connectionId: generationRoute.connectionId,
      model: generationRoute.model,
    });

    const resolution = await resolveProviderConnectionRoute({
      connectionId: generationRoute.connectionId,
      model: generationRoute.model,
      modality: generationRoute.modality,
      userId: context.userId,
      userGroupId: context.userGroupId,
      llmSetupId: context.setup.id,
    });

    return {
      route: resolution.route,
      providerApiKey: resolution.providerApiKey,
      userGroupId: context.userGroupId,
      llmSetupId: context.setup.id,
      kind,
      workflow: generationRoute.workflow,
      modality: generationRoute.modality,
      ...(generationRoute.voice ? { voice: generationRoute.voice } : {}),
    };
  }
}

import * as functions from 'firebase-functions';
import type { GenerationKind } from '@shared-types';
import { resolveGenerationKind } from '@shared-types';
import {
  LlmSetupRepository,
  type SetupGenerationRouteResolution,
} from './llm-setup-repository';
import type { LlmCapability, ResolvedRoute } from './types';
import { patchProviderCostContext } from '@study-forge/backend-billing/provider-cost/provider-cost-context';

export interface GenerationRouteResolution {
  route: ResolvedRoute;
  providerApiKey?: string;
  userGroupId: string;
  llmSetupId: string;
  kind: GenerationKind;
  workflow: SetupGenerationRouteResolution['workflow'];
  modality: SetupGenerationRouteResolution['modality'];
  voice?: string;
}

export interface LlmGenerationRouteOptions {
  userId: string;
  useDiagramQuizCriticRoute?: boolean;
}

export class LlmGenerationRouteResolver {
  static async resolve(
    capability: LlmCapability | string,
    options: LlmGenerationRouteOptions,
  ): Promise<GenerationRouteResolution> {
    const kind = resolveGenerationKind(capability);

    try {
      const setupResolution = await LlmSetupRepository.resolveGenerationRoute(
        options.userId,
        kind,
        options.useDiagramQuizCriticRoute,
      );

      functions.logger.info('LLM generation route resolved', {
        capability,
        kind: setupResolution.kind,
        userId: options.userId,
        userGroupId: setupResolution.userGroupId,
        llmSetupId: setupResolution.llmSetupId,
        workflow: setupResolution.workflow,
        modality: setupResolution.modality,
        providerType: setupResolution.route.providerType,
        model: setupResolution.route.model,
      });

      patchProviderCostContext({
        connectionId: setupResolution.route.connectionId,
        llmSetupId: setupResolution.llmSetupId,
        userGroupId: setupResolution.userGroupId,
        workflow: setupResolution.workflow,
        modality: setupResolution.modality,
      });

      return setupResolution;
    } catch (error) {
      functions.logger.error('LlmGenerationRouteResolver failed', {
        capability,
        kind,
        userId: options.userId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
}

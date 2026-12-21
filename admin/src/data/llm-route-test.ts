import 'server-only';

import type {
  GenerationKind,
  IGenerationRoute,
  LlmProviderKind,
} from '@shared-types';
import { isGenerationKind } from '@shared-types';
import { parseGenerationRoute, validateGenerationRoute } from './llm-setups';
import { sendRouteProbe } from './llm-route-probe';
import { readProviderCallTarget } from './model-settings';
import { listProviderConnectionCatalog } from './provider-connections';

export interface IRouteTestResult {
  success: boolean;
  message: string;
}

const PROVIDER_LABELS: Record<LlmProviderKind, string> = {
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  minimax: 'MiniMax',
  together: 'Together',
};

/**
 * Sends one small request through a route. A provider refusal is a test result
 * (`success: false`); only an unusable route or missing credentials throw.
 */
export async function testGenerationRoute(
  kind: GenerationKind,
  input: IGenerationRoute,
): Promise<IRouteTestResult> {
  const route = await validateGenerationRoute(kind, input);
  const connection = (await listProviderConnectionCatalog()).find(
    (entry) => entry.id === route.connectionId,
  );
  if (!connection) {
    throw new Error('Selected provider connection does not exist.');
  }

  const providerLabel = PROVIDER_LABELS[connection.providerKind];
  const target = await readProviderCallTarget(connection.id, providerLabel);
  const startedAt = Date.now();

  try {
    await sendRouteProbe({
      kind,
      route,
      providerKind: connection.providerKind,
      providerLabel,
      target,
    });
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  return { success: true, message: `Works. Answered in ${seconds}s.` };
}

export async function testGenerationRouteFromRequest(
  body: unknown,
): Promise<IRouteTestResult> {
  const kind =
    typeof body === 'object' && body !== null && 'kind' in body
      ? body.kind
      : undefined;
  const route =
    typeof body === 'object' && body !== null && 'route' in body
      ? parseGenerationRoute(body.route)
      : null;

  if (typeof kind !== 'string' || !isGenerationKind(kind)) {
    throw new Error('Unknown generation kind.');
  }
  if (!route) {
    throw new Error('Select a provider connection and a model first.');
  }

  return testGenerationRoute(kind, route);
}

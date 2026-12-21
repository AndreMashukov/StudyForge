'use client';

import type {
  GenerationKind,
  ICreateLlmSetupRequest,
  IGenerationRoute,
  IUpdateLlmSetupRequest,
} from '@shared-types';
import { requestMutation } from './client';

export async function saveLlmSetup(
  setupId: string | undefined,
  payload: ICreateLlmSetupRequest | IUpdateLlmSetupRequest
) {
  return requestMutation(
    setupId ? `/api/llm-setups/${setupId}` : '/api/llm-setups',
    {
      method: setupId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

/** Sends one small real request through a route, saved or not. */
export async function testGenerationRoute(
  kind: GenerationKind,
  route: IGenerationRoute
) {
  return requestMutation('/api/llm-setups/test-route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, route }),
  });
}

export async function deleteLlmSetup(setupId: string) {
  return requestMutation(
    `/api/llm-setups/${setupId}`,
    { method: 'DELETE' }
  );
}

'use server';

import {
  GoldenDatasetError,
  removeGoldenCase,
  saveGoldenLabel,
} from '@admin/data/artifact-golden-cases';

interface IGoldenActionResult {
  error?: string;
}

export async function saveGoldenLabelAction(
  evaluationId: string,
  questionIndex: number,
  input: unknown,
): Promise<IGoldenActionResult> {
  try {
    await saveGoldenLabel(evaluationId, questionIndex, input);
    return {};
  } catch (error) {
    if (error instanceof GoldenDatasetError) return { error: error.message };
    throw error;
  }
}

export async function removeGoldenLabelAction(
  caseId: string,
): Promise<IGoldenActionResult> {
  await removeGoldenCase(caseId);
  return {};
}

'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  confirmExperiment,
  createExperiment,
  ExperimentError,
} from '@admin/data/artifact-experiments';

const EXPERIMENTS_PATH = '/evaluations/golden-dataset/experiments';

interface IStartExperimentResult {
  id?: string;
  error?: string;
}

export async function startExperimentAction(
  input: unknown,
): Promise<IStartExperimentResult> {
  try {
    const id = await createExperiment(input);
    revalidatePath(EXPERIMENTS_PATH);
    return { id };
  } catch (error) {
    if (error instanceof ExperimentError) return { error: error.message };
    throw error;
  }
}

export async function confirmExperimentAction(id: string) {
  const confirmation = await confirmExperiment(id);
  revalidatePath(EXPERIMENTS_PATH);
  redirect(`${EXPERIMENTS_PATH}/${confirmation}`);
}

import { functionSelector, type IFunctionCodebase } from './codebases';
import type { IDiscoveredExport } from './function-graph';
import { newRetryWorkers } from './plan-core';
import type { IPlannedFunction } from './schema';

export const FUNCTION_BATCH_SIZE = 10;

interface IFunctionDeploymentLane {
  codebase: string;
  source: string;
}

export interface IFunctionDeploymentBatch {
  codebase: string;
  selectors: string[];
  force: boolean;
}

export function functionDeploymentMatrix(
  functions: IPlannedFunction[],
  codebases: IFunctionCodebase[],
): { include: IFunctionDeploymentLane[] } {
  const configured = new Map(codebases.map(({ name, source }) => [name, source]));
  const include: IFunctionDeploymentLane[] = [];
  const names = new Set<string>();
  for (const entry of functions) {
    functionSelector(entry.name, entry.codebase);
    if (names.has(entry.name)) throw new Error(`The release plan contains duplicate function ${entry.name}.`);
    names.add(entry.name);
  }
  for (const codebase of [...new Set(functions.map((entry) => entry.codebase))].sort()) {
    const source = configured.get(codebase);
    if (!source) throw new Error(`The release plan refers to unknown Firebase codebase ${codebase}.`);
    include.push({ codebase, source });
  }
  return { include };
}

/** Scope deployments to exact exported names. Each codebase lane runs its
 * batches sequentially while the workflow limits concurrent lanes to two.
 */
export function functionDeploymentBatches(
  functions: IPlannedFunction[],
  builtExports: IDiscoveredExport[],
  codebase?: string,
): IFunctionDeploymentBatch[] {
  const selected = functions.filter((entry) => codebase === undefined || entry.codebase === codebase);
  if (codebase !== undefined && selected.length === 0) {
    throw new Error(`The release plan contains no functions for codebase ${codebase}.`);
  }
  const built = new Map(builtExports.map((entry) => [entry.name, entry]));
  const names = new Set<string>();
  for (const entry of selected) {
    if (names.has(entry.name) || built.get(entry.name)?.codebase !== entry.codebase) {
      throw new Error(`The built Firebase exports do not match the release plan for ${entry.name}.`);
    }
    names.add(entry.name);
  }

  const retryWorkers = newRetryWorkers(selected);
  for (const worker of retryWorkers) {
    if (built.get(worker.name)?.trigger !== 'event') {
      throw new Error(`The retry-enabled worker ${worker.name} is missing from the built functions bundle.`);
    }
  }
  const regular = selected.filter((entry) => !retryWorkers.includes(entry));
  const batches: IFunctionDeploymentBatch[] = [];
  for (const { entries, force } of [{ entries: retryWorkers, force: true }, { entries: regular, force: false }]) {
    const owners = [...new Set(entries.map((entry) => entry.codebase))].sort();
    for (const owner of owners) {
      const enqueued = entries.filter((entry) => entry.codebase === owner);
      for (let start = 0; start < enqueued.length; start += FUNCTION_BATCH_SIZE) {
        batches.push({
          codebase: owner,
          selectors: enqueued.slice(start, start + FUNCTION_BATCH_SIZE)
            .map((entry) => functionSelector(entry.name, entry.codebase)),
          force,
        });
      }
    }
  }
  return batches;
}

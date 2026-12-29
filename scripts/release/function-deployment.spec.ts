import { describe, expect, it } from 'vitest';
import { readCodebases } from './codebases';
import { functionDeploymentBatches, functionDeploymentMatrix, FUNCTION_BATCH_SIZE } from './function-deployment';
import type { IDiscoveredExport } from './function-graph';
import type { IPlannedFunction } from './schema';

function planned(name: string, codebase = 'ai', isNew = false): IPlannedFunction {
  return { name, codebase, sources: [isNew ? 'new' : 'graph'], reasons: [] };
}

function built(entry: IPlannedFunction, trigger: IDiscoveredExport['trigger'] = 'callable'): IDiscoveredExport {
  return { name: entry.name, codebase: entry.codebase, trigger, eventType: null, secrets: [], invoker: null };
}

describe('functionDeploymentMatrix', () => {
  it('creates one job per affected codebase, with its own runtime package', () => {
    const functions = [planned('generateQuiz'), planned('createApiKey', 'default'), planned('generateFlashcards')];
    expect(functionDeploymentMatrix(functions, readCodebases())).toEqual({
      include: [
        { codebase: 'ai', source: 'functions/ai' },
        { codebase: 'default', source: 'functions' },
      ],
    });
  });

  it('creates no jobs for a release without functions', () => {
    expect(functionDeploymentMatrix([], readCodebases())).toEqual({ include: [] });
  });

  it('rejects unknown codebases and duplicate endpoints across lanes', () => {
    expect(() => functionDeploymentMatrix([planned('testFn', 'unknown')], readCodebases())).toThrow('unknown Firebase codebase');
    expect(() => functionDeploymentMatrix([planned('testFn'), planned('testFn', 'default')], readCodebases())).toThrow('duplicate function');
  });
});

describe('functionDeploymentBatches', () => {
  it('batches only the selected lane, with at most ten exact selectors', () => {
    const aiFunctions = Array.from({ length: 23 }, (_, index) => planned(`aiFunction${index}`));
    const otherFunctions = [planned('createApiKey', 'default'), planned('supportCommandCdc', 'support')];
    const functions = [...aiFunctions, ...otherFunctions];
    const batches = functionDeploymentBatches(functions, aiFunctions.map((entry) => built(entry)), 'ai');
    expect(batches.map((batch) => batch.selectors.length)).toEqual([FUNCTION_BATCH_SIZE, FUNCTION_BATCH_SIZE, 3]);
    expect(batches.every((batch) => batch.codebase === 'ai' && !batch.force)).toBe(true);
    expect(batches.flatMap((batch) => batch.selectors)).toEqual(aiFunctions.map((entry) => `functions:ai:${entry.name}`));
  });

  it('deploys new retry workers separately before regular functions and never forces existing workers', () => {
    const newWorker = planned('syncArtifactGoldenCase', 'ai', true);
    const existingWorker = planned('requestCompletedArtifactEvaluation');
    const functions = [planned('generateQuiz'), newWorker, existingWorker];
    const batches = functionDeploymentBatches(functions, [built(functions[0]), built(newWorker, 'event'), built(existingWorker, 'event')], 'ai');
    expect(batches).toEqual([
      { codebase: 'ai', selectors: ['functions:ai:syncArtifactGoldenCase'], force: true },
      { codebase: 'ai', selectors: ['functions:ai:generateQuiz', 'functions:ai:requestCompletedArtifactEvaluation'], force: false },
    ]);
  });

  it('keeps the manual all-codebase command separated by codebase', () => {
    const functions = [planned('generateQuiz'), planned('createApiKey', 'default'), planned('supportCommandCdc', 'support')];
    expect(functionDeploymentBatches(functions, functions.map((entry) => built(entry)))).toEqual([
      { codebase: 'ai', selectors: ['functions:ai:generateQuiz'], force: false },
      { codebase: 'default', selectors: ['functions:default:createApiKey'], force: false },
      { codebase: 'support', selectors: ['functions:support:supportCommandCdc'], force: false },
    ]);
  });

  it('rejects missing exports, wrong owners, empty lanes and invalid retry triggers', () => {
    const fn = planned('generateQuiz');
    expect(() => functionDeploymentBatches([fn], [], 'ai')).toThrow('do not match');
    expect(() => functionDeploymentBatches([fn], [built(planned('generateQuiz', 'default'))], 'ai')).toThrow('do not match');
    expect(() => functionDeploymentBatches([fn], [], 'support')).toThrow('no functions');
    const worker = planned('syncArtifactGoldenCase', 'ai', true);
    expect(() => functionDeploymentBatches([worker], [built(worker)], 'ai')).toThrow('retry-enabled worker');
  });
});

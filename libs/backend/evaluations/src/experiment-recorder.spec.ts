import { Client } from 'langsmith';
import type { Example } from 'langsmith/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  scoreExperiment,
  type IArtifactExperimentAnswer,
  type IArtifactExperimentReview,
} from '@shared-types/artifact-experiments';

interface IRunOutputs {
  checks: Record<string, string>;
}
interface IEvaluateOptions {
  data: Example[];
  numRepetitions: number;
  evaluators: ((args: {
    run: { outputs?: IRunOutputs };
    example: Example;
  }) => { key: string; score: number }[])[];
  summaryEvaluators: (() => { key: string; score: number }[])[];
}
interface IPublishedRun {
  reference_example_id: string;
  outputs?: IRunOutputs;
  feedback_stats: Record<string, object>;
}

/** Runs the target as the SDK does, which only logs what it cannot send. */
const sdk = vi.hoisted(() => ({
  exampleId: '',
  runs: new Array<object>(),
  summary: {},
  /** Which runs or scores get lost on the way. */
  lose: (_run: object): object | undefined => _run,
  loseSummary: false,
}));
vi.mock('langsmith/traceable', () => ({
  getCurrentRunTree: () => ({ reference_example_id: sdk.exampleId }),
}));
vi.mock('langsmith/evaluation', () => ({
  evaluate: async (
    target: () => Promise<IRunOutputs>,
    options: IEvaluateOptions,
  ) => {
    for (let run = 0; run < options.numRepetitions; run += 1)
      for (const example of options.data) {
        sdk.exampleId = example.id;
        const outputs = await target().catch(() => undefined);
        const published: IPublishedRun = {
          reference_example_id: example.id,
          outputs,
          feedback_stats: Object.fromEntries(
            options.evaluators
              .flatMap((score) => score({ run: { outputs }, example }))
              .map(({ key, score }) => [key, { n: 1, avg: score }]),
          ),
        };
        sdk.runs.push(published);
      }
    if (!sdk.loseSummary)
      sdk.summary = Object.fromEntries(
        options.summaryEvaluators
          .flatMap((summarize) => summarize())
          .map(({ key, score }) => [key, { n: 1, avg: score }]),
      );
    return { experimentName: 'jev-dev-1' };
  },
}));

import { recordExperiment } from './experiment-recorder';

const labels = new Map([
  ['one', { unique_answer: 'fail' as const, visual_clues: 'pass' as const }],
  ['two', { unique_answer: 'fail' as const }],
]);
const examples = [...labels].map(([id, checks]) => ({
  id,
  outputs: { checks },
  inputs: {},
  dataset_id: 'dataset',
  created_at: '',
  modified_at: '',
  runs: [],
}));
/** One problem is never found. The other is found in the only run that has an answer about it. */
const uneven: IArtifactExperimentReview[] = [
  {
    quizKey: 'quiz',
    repetition: 0,
    answers: [
      {
        caseId: 'one',
        checks: { unique_answer: 'pass', visual_clues: 'fail' },
      },
      { caseId: 'two', checks: { unique_answer: 'fail' } },
    ],
  },
  {
    quizKey: 'quiz',
    repetition: 1,
    answers: [
      {
        caseId: 'one',
        checks: { unique_answer: 'pass', visual_clues: 'pass' },
      },
    ],
  },
];

async function record(
  reviews: IArtifactExperimentReview[],
  threshold = 0.5,
): Promise<string> {
  const client = new Client({ apiKey: 'key', autoBatchTracing: false });
  vi.spyOn(client, 'awaitPendingTraceBatches').mockResolvedValue();
  vi.spyOn(client, 'readProject').mockImplementation(async () => ({
    id: 'project-id',
    tenant_id: '',
    start_time: 0,
    session_feedback_stats: sdk.summary,
  }));
  vi.spyOn(client, 'runs', 'get').mockReturnValue(
    Object.assign(Object.create(null), {
      query: async function* () {
        yield* sdk.runs.flatMap((run) => sdk.lose(run) ?? []);
      },
    }),
  );
  const settled = recordExperiment({
    client,
    examples,
    repetitions: 2,
    threshold,
    experimentPrefix: 'jev-dev',
    metadata: {},
    readAnswer: async (
      exampleId,
      repetition,
    ): Promise<IArtifactExperimentAnswer | undefined> =>
      reviews
        .filter((review) => review.repetition === repetition)
        .flatMap(({ answers }) => answers)
        .find(({ caseId }) => caseId === exampleId),
  }).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  const result = await settled;
  if ('error' in result) throw result.error;
  return result.value;
}

beforeEach(() => {
  vi.useFakeTimers();
  sdk.runs.length = 0;
  sdk.summary = {};
  sdk.lose = (run) => run;
  sdk.loseSummary = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('recordExperiment', () => {
  it('gives the experiment the scores of its page, however uneven the answers', async () => {
    expect(await record(uneven)).toBe('project-id');
    const { total } = scoreExperiment({ reviews: uneven }, labels, 0.5);
    // Counting single answers would give 1 of 3 instead.
    expect(total.found / total.labeled).toBe(0.5);
    expect(sdk.summary).toMatchObject({
      problems_found: { avg: 0.5 },
      false_alarm_rate: { avg: total.falseAlarms / total.fine },
    });
  });

  it('applies the cut-off to answers with probabilities', async () => {
    const answered = (repetition: number): IArtifactExperimentReview => ({
      quizKey: 'quiz',
      repetition,
      answers: ['one', 'two'].map((caseId) => ({
        caseId,
        checks: { unique_answer: 'pass' },
        probabilities: { unique_answer: 0.4 },
      })),
    });
    await record([answered(0), answered(1)], 0.3);
    expect(sdk.summary).toMatchObject({ problems_found: { avg: 1 } });
    expect(sdk.runs[0]).toMatchObject({
      outputs: { checks: { unique_answer: 'fail' } },
      feedback_stats: { found_unique_answer: { avg: 1 } },
    });
  });

  it('waits for runs that LangSmith does not show yet', async () => {
    let looks = 0;
    sdk.lose = (run) => ((looks += 1) > 8 ? run : undefined);
    expect(await record(uneven)).toBe('project-id');
    expect(looks).toBeGreaterThan(8);
  });

  it('fails if an answer or a score never arrives', async () => {
    sdk.lose = (run) => (run === sdk.runs[0] ? undefined : run);
    await expect(record(uneven)).rejects.toThrow('missing 1 answers or scores');
    sdk.runs.length = 0;
    sdk.lose = (run) =>
      run === sdk.runs[1] ? { ...run, feedback_stats: {} } : run;
    await expect(record(uneven)).rejects.toThrow('missing 1 answers or scores');
    sdk.runs.length = 0;
    sdk.summary = {};
    sdk.lose = (run) => run;
    sdk.loseSummary = true;
    await expect(record(uneven)).rejects.toThrow('missing 2 answers or scores');
  });
});

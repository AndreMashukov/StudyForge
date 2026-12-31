/** Records a rubric reviewer's answers as a LangSmith experiment on the golden dataset. */
import type { Client } from 'langsmith';
import { evaluate } from 'langsmith/evaluation';
import type { Example } from 'langsmith/schemas';
import { getCurrentRunTree } from 'langsmith/traceable';
import { z } from 'zod';
import {
  artifactExperimentReviewSchema,
  experimentOutcome,
  scoreExperiment,
  type GoldenLabels,
  type IArtifactExperimentAnswer,
  type IArtifactExperimentReview,
} from '@shared-types/artifact-experiments';
import {
  ARTIFACT_GOLDEN_CHECKS,
  artifactGoldenCaseSchema,
  type IArtifactGoldenChecks,
} from '@shared-types/artifact-golden-cases';

/** LangSmith shows new runs and scores after some seconds. */
const VERIFY_ATTEMPTS = 24;
const VERIFY_DELAY_MS = 5_000;

const labelSchema = artifactGoldenCaseSchema.pick({ checks: true });
const verdictsSchema =
  artifactExperimentReviewSchema.shape.answers.element.pick({ checks: true });

/**
 * Per question: found_<check> is 1 if the reviewer failed a check that the label fails, and
 * false_alarms counts the checks it failed that the label passes.
 */
export function scoreGoldenChecks(
  verdicts: IArtifactExperimentAnswer['checks'],
  label: IArtifactGoldenChecks,
) {
  const failed = ARTIFACT_GOLDEN_CHECKS.filter(
    (check) => verdicts[check] === 'fail',
  );
  const falseAlarms = failed.filter((check) => label[check] === 'pass');
  return [
    ...ARTIFACT_GOLDEN_CHECKS.filter((check) => label[check] === 'fail').map(
      (check) => ({
        key: `found_${check}`,
        score: failed.includes(check) ? 1 : 0,
      }),
    ),
    {
      key: 'false_alarms',
      score: falseAlarms.length,
      comment: falseAlarms.join(', '),
    },
  ];
}

/** Per experiment: problems_found and false_alarm_rate, scored as on the experiment's page. */
export function summarizeGoldenChecks(
  reviews: readonly IArtifactExperimentReview[],
  labels: GoldenLabels,
  threshold: number,
) {
  const { total } = scoreExperiment({ reviews }, labels, threshold);
  const share = (key: string, part: number, whole: number) =>
    whole
      ? [
          {
            key,
            score: part / whole,
            comment: `${Number(part.toFixed(1))} of ${whole} in an average run`,
          },
        ]
      : [];
  return [
    ...share('problems_found', total.found, total.labeled),
    ...share('false_alarm_rate', total.falseAlarms, total.fine),
  ];
}

/** What LangSmith has to show for a question. */
interface IExpectedRuns {
  answered: number;
  scoreKeys: string[];
}

const publishedRunSchema = z.object({
  reference_example_id: z.string(),
  outputs: z.object({ checks: z.record(z.string(), z.string()) }),
  feedback_stats: z.record(z.string(), z.unknown()),
});
const publishedProjectSchema = z.object({
  session_feedback_stats: z.record(z.string(), z.unknown()),
});

/** Counts the answers and experiment scores that LangSmith does not show in full. */
async function countMissing(
  client: Client,
  projectId: string,
  startedAt: string,
  expected: ReadonlyMap<string, IExpectedRuns>,
  summaryKeys: readonly string[],
): Promise<number> {
  const published = new Map<string, number>();
  for await (const raw of client.runs.query({
    project_ids: [projectId],
    is_root: true,
    min_start_time: startedAt,
    selects: ['ID', 'REFERENCE_EXAMPLE_ID', 'OUTPUTS', 'FEEDBACK_STATS'],
  })) {
    const run = publishedRunSchema.safeParse(raw).data;
    if (!run) continue;
    const { reference_example_id: exampleId, feedback_stats: scores } = run;
    if (expected.get(exampleId)?.scoreKeys.every((key) => key in scores))
      published.set(exampleId, (published.get(exampleId) ?? 0) + 1);
  }
  const project = publishedProjectSchema.safeParse(
    await client.readProject({ projectId, includeStats: true }),
  ).data;
  return [...expected].reduce(
    (missing, [exampleId, { answered }]) =>
      missing + Math.max(0, answered - (published.get(exampleId) ?? 0)),
    summaryKeys.filter(
      (key) => !(key in (project?.session_feedback_stats ?? {})),
    ).length,
  );
}

interface IRecordedExperiment {
  client: Client;
  examples: Example[];
  repetitions: number;
  /** The cut-off for answers with probabilities. */
  threshold: number;
  experimentPrefix: string;
  metadata: Record<string, unknown>;
  /** The answer about one question, if the reviewer gave a usable one. */
  readAnswer: (
    exampleId: string,
    repetition: number,
  ) => Promise<IArtifactExperimentAnswer | undefined>;
}

/**
 * Adds a run for each question and repetition. Returns the ID of the LangSmith project. Throws if
 * LangSmith does not show every answer with its scores in the end, as the SDK only logs what it
 * could not send.
 */
export async function recordExperiment({
  client,
  examples,
  repetitions,
  threshold,
  experimentPrefix,
  metadata,
  readAnswer,
}: IRecordedExperiment): Promise<string> {
  // A minute early, in case the clocks differ.
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  const labels = new Map(
    examples.map(({ id, outputs }) => [id, labelSchema.parse(outputs).checks]),
  );
  const runsStarted = new Map<string, number>();
  const reviews: IArtifactExperimentReview[] = [];

  async function reviewQuestion() {
    const exampleId = getCurrentRunTree().reference_example_id ?? '';
    // The SDK repeats all examples, so the nth run of an example is its nth repetition.
    const repetition = runsStarted.get(exampleId) ?? 0;
    runsStarted.set(exampleId, repetition + 1);
    const answer = await readAnswer(exampleId, repetition);
    if (!answer) throw new Error('The reviewer gave no usable reply');
    reviews.push({
      quizKey: exampleId,
      repetition,
      answers: [{ ...answer, caseId: exampleId }],
    });
    return {
      checks: Object.fromEntries(
        ARTIFACT_GOLDEN_CHECKS.map((check) => [
          check,
          experimentOutcome(answer, check, threshold),
        ]),
      ),
      probabilities: answer.probabilities,
    };
  }

  const summarize = () => summarizeGoldenChecks(reviews, labels, threshold);
  const { experimentName } = await evaluate(reviewQuestion, {
    data: examples,
    client,
    evaluators: [
      function scoreAnswer({ run, example }) {
        const answer = verdictsSchema.safeParse(run.outputs).data;
        const label = labels.get(example?.id ?? '');
        // A question without an answer is not scored.
        return answer && label ? scoreGoldenChecks(answer.checks, label) : [];
      },
    ],
    summaryEvaluators: [summarize],
    experimentPrefix,
    numRepetitions: repetitions,
    // Questions of one quiz share a review, so this does not multiply the requests.
    maxConcurrency: 4,
    metadata,
  });
  // The runs are sent in the background.
  await client.awaitPendingTraceBatches();

  const { id: projectId } = await client.readProject({
    projectName: experimentName,
  });
  const expected = new Map(
    [...labels].map(([exampleId, label]): [string, IExpectedRuns] => [
      exampleId,
      {
        answered: reviews.filter(({ quizKey }) => quizKey === exampleId).length,
        scoreKeys: scoreGoldenChecks({}, label).map(({ key }) => key),
      },
    ]),
  );
  const summaryKeys = summarize().map(({ key }) => key);
  let missing = 0;
  for (let attempt = 1; attempt <= VERIFY_ATTEMPTS; attempt += 1) {
    missing = await countMissing(
      client,
      projectId,
      startedAt,
      expected,
      summaryKeys,
    );
    if (!missing) return projectId;
    if (attempt < VERIFY_ATTEMPTS)
      await new Promise((resolve) => setTimeout(resolve, VERIFY_DELAY_MS));
  }
  throw new Error(`LangSmith is missing ${missing} answers or scores`);
}

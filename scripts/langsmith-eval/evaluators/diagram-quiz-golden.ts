/**
 * Scores a diagram quiz rubric reviewer's verdicts against the golden dataset's labels.
 *
 * Per question: found_<check> is 1 if the reviewer failed a check that the label fails, and
 * false_alarms counts the checks it failed that the label passes. Per experiment:
 * problems_found and false_alarm_rate. A question without a review is not scored.
 */
import type { Example, Run } from 'langsmith/schemas';
import { z } from 'zod';
import {
  ARTIFACT_GOLDEN_CHECKS,
  type ArtifactGoldenCheck,
} from '@shared-types/artifact-golden-cases';

/** A reviewer's verdicts, or a label, which is never "unclear". */
const checksSchema = z.object({
  checks: z.partialRecord(
    z.enum(ARTIFACT_GOLDEN_CHECKS),
    z.enum(['pass', 'fail', 'unclear']),
  ),
});

interface IQuestionScore {
  /** Checks that the label fails. */
  labeled: ArtifactGoldenCheck[];
  found: ArtifactGoldenCheck[];
  /** Checks that the label passes. */
  fine: ArtifactGoldenCheck[];
  falseAlarms: ArtifactGoldenCheck[];
}

function scoreQuestion(
  outputs: unknown,
  referenceOutputs: unknown,
): IQuestionScore | undefined {
  const verdicts = checksSchema.safeParse(outputs).data?.checks;
  const labels = checksSchema.safeParse(referenceOutputs).data?.checks;
  if (!verdicts || !labels) return undefined;
  const labeled = ARTIFACT_GOLDEN_CHECKS.filter(
    (check) => labels[check] === 'fail',
  );
  const fine = ARTIFACT_GOLDEN_CHECKS.filter(
    (check) => labels[check] === 'pass',
  );
  return {
    labeled,
    found: labeled.filter((check) => verdicts[check] === 'fail'),
    fine,
    falseAlarms: fine.filter((check) => verdicts[check] === 'fail'),
  };
}

export function scoreGoldenChecks({
  outputs,
  referenceOutputs,
}: {
  outputs?: unknown;
  referenceOutputs?: unknown;
}) {
  const score = scoreQuestion(outputs, referenceOutputs);
  if (!score) return [];
  return [
    ...score.labeled.map((check) => ({
      key: `found_${check}`,
      score: score.found.includes(check) ? 1 : 0,
    })),
    {
      key: 'false_alarms',
      score: score.falseAlarms.length,
      comment: score.falseAlarms.join(', '),
    },
  ];
}

export function summarizeGoldenChecks({
  runs,
  examples,
}: {
  runs: Run[];
  examples: Example[];
}) {
  // Runs finish out of order, so each finds its label by ID.
  const labels = new Map(
    examples.map((example) => [example.id, example.outputs]),
  );
  const scores = runs.flatMap(
    (run) =>
      scoreQuestion(run.outputs, labels.get(run.reference_example_id ?? '')) ??
      [],
  );
  const count = (field: keyof IQuestionScore) =>
    scores.reduce((total, score) => total + score[field].length, 0);
  const share = (
    key: string,
    part: keyof IQuestionScore,
    whole: keyof IQuestionScore,
  ) => ({
    key,
    score: count(whole) ? count(part) / count(whole) : null,
    comment: `${count(part)} of ${count(whole)}`,
  });
  return [
    share('problems_found', 'found', 'labeled'),
    share('false_alarm_rate', 'falseAlarms', 'fine'),
  ];
}

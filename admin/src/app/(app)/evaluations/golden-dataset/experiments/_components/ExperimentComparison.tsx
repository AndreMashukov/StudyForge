import { GitCompareArrows } from 'lucide-react';
import {
  scoreExperiment,
  selectComparableLabels,
  type GoldenLabels,
  type IExperimentScore,
} from '@shared-types/artifact-experiments';
import { ARTIFACT_GOLDEN_CHECKS } from '@shared-types/artifact-golden-cases';
import { DECISION_RUBRIC_THRESHOLD } from '@shared-types/diagram-quiz-rubric-wording';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { SelectField } from '@admin/components/ui/SelectField';
import { SubmitButton } from '@admin/components/ui/SubmitButton';
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@admin/components/ui/Table';
import {
  listChangedChecks,
  type IAdminArtifactExperiment,
  type IReviewedArtifactExperiment,
} from '@admin/data/artifact-experiments';
import { describeRubricCheck } from '../../../_components/rubric-labels';
import {
  describeDifference,
  formatAverage,
  formatDate,
  formatDifference,
  formatRange,
} from './experiment-format';

function describeExperiment(experiment: IAdminArtifactExperiment): string {
  const changed = listChangedChecks(experiment).length;
  const wording = changed ? `${changed} changed` : 'shipped wording';
  return `${experiment.model} · ${wording} · ${formatDate(experiment.createdAt)}`;
}

interface IScoreCellsProps {
  score: IExperimentScore;
  baseline?: IExperimentScore;
  value: 'found' | 'falseAlarms';
  outOf: 'labeled' | 'fine';
  range: 'foundRange' | 'falseAlarmsRange';
}

function ScoreCells({
  score,
  baseline,
  value,
  outOf,
  range,
}: IScoreCellsProps) {
  // Neither side has anything to find or to get wrong here.
  const isEmpty = !score[outOf];
  const describe = (side: IExperimentScore) => (
    <TableCell className="whitespace-nowrap tabular-nums">
      {isEmpty ? (
        '—'
      ) : (
        <>
          {formatAverage(side[value])} of {side[outOf]}
          <span className="block text-xs text-muted-foreground">
            {formatRange(side[range])}
          </span>
        </>
      )}
    </TableCell>
  );
  return (
    <>
      {describe(score)}
      {baseline && describe(baseline)}
      {baseline && (
        <TableCell className="font-medium tabular-nums">
          {isEmpty ? '—' : formatDifference(score[value] - baseline[value])}
        </TableCell>
      )}
    </>
  );
}

interface IExperimentComparisonProps {
  experiment: IReviewedArtifactExperiment;
  baseline?: IReviewedArtifactExperiment;
  baselines: IAdminArtifactExperiment[];
  labels: GoldenLabels;
}

export function ExperimentComparison({
  experiment,
  baseline,
  baselines,
  labels,
}: IExperimentComparisonProps) {
  const compared = selectComparableLabels(
    labels,
    baseline ? [experiment, baseline] : [experiment],
  );
  const own = scoreExperiment(experiment, compared, DECISION_RUBRIC_THRESHOLD);
  const other =
    baseline && scoreExperiment(baseline, compared, DECISION_RUBRIC_THRESHOLD);
  const rows = [
    { name: 'All checks', score: own.total, baseline: other?.total },
    ...ARTIFACT_GOLDEN_CHECKS.map((check) => ({
      name: describeRubricCheck(check),
      score: own.checks[check],
      baseline: other?.checks[check],
    })),
  ];
  const groups = ['Problems found', 'False alarms'];
  return (
    <Card className="overflow-hidden">
      <CardHeader className="p-5">
        <CardTitle className="text-lg">Scores</CardTitle>
        <CardDescription>
          {baseline
            ? `Compared on the ${own.questions} labeled questions that both have answered. `
            : 'There is no other completed experiment on this split with the live reviewer and the shipped wording to compare with. '}
          {baseline && other && describeDifference(own.total, other.total)}
        </CardDescription>
      </CardHeader>
      {baselines.length > 0 && (
        <CardContent className="px-5 pb-5">
          <form className="flex flex-wrap items-end gap-3">
            <SelectField
              // A new default only takes effect in a new field.
              key={baseline?.id}
              name="baseline"
              label="Baseline"
              defaultValue={baseline?.id ?? baselines[0].id}
              options={baselines.map((entry) => ({
                value: entry.id,
                label: describeExperiment(entry),
              }))}
              className="w-full sm:w-[32rem]"
            />
            <SubmitButton variant="outline">
              <GitCompareArrows className="mr-2 size-4" aria-hidden="true" />
              Compare
            </SubmitButton>
          </form>
        </CardContent>
      )}
      <Table className="min-w-[760px]">
        <TableHeader>
          <tr>
            <TableHead rowSpan={2}>Check</TableHead>
            {groups.map((group) => (
              <TableHead
                key={group}
                scope="colgroup"
                colSpan={baseline ? 3 : 1}
              >
                {group}
              </TableHead>
            ))}
          </tr>
          <tr>
            {groups.flatMap((group) =>
              (baseline
                ? ['This one', 'Baseline', 'Difference']
                : ['This one']
              ).map((column) => (
                <TableHead key={`${group} ${column}`}>{column}</TableHead>
              )),
            )}
          </tr>
        </TableHeader>
        <tbody>
          {rows.map(({ name, score, baseline: baselineScore }) => (
            <TableRow key={name}>
              <TableCell className="font-medium first-letter:uppercase">
                {name}
              </TableCell>
              <ScoreCells
                score={score}
                baseline={baselineScore}
                value="found"
                outOf="labeled"
                range="foundRange"
              />
              <ScoreCells
                score={score}
                baseline={baselineScore}
                value="falseAlarms"
                outOf="fine"
                range="falseAlarmsRange"
              />
            </TableRow>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

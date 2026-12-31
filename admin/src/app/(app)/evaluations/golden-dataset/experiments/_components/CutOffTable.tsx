import {
  scoreExperiment,
  type GoldenLabels,
  type IReviewedExperiment,
} from '@shared-types/artifact-experiments';
import { DECISION_RUBRIC_THRESHOLD } from '@shared-types/diagram-quiz-rubric-wording';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@admin/components/ui/Table';
import { formatAverage, formatRange } from './experiment-format';

const CUT_OFFS = [0.3, 0.4, 0.5, 0.6, 0.7];

interface ICutOffTableProps {
  experiment: IReviewedExperiment;
  labels: GoldenLabels;
}

export function CutOffTable({ experiment, labels }: ICutOffTableProps) {
  return (
    <Card className="overflow-hidden">
      <CardHeader className="p-5">
        <CardTitle className="text-lg">Cut-off</CardTitle>
        <CardDescription>
          A check fails from this probability of a problem up. The same answers,
          scored at other cut-offs. The live one only changes with a commit.
        </CardDescription>
      </CardHeader>
      <Table>
        <TableHeader>
          <tr>
            <TableHead>Cut-off</TableHead>
            <TableHead>Problems found</TableHead>
            <TableHead>False alarms</TableHead>
          </tr>
        </TableHeader>
        <tbody>
          {CUT_OFFS.map((cutOff) => {
            const { total } = scoreExperiment(experiment, labels, cutOff);
            return (
              <TableRow key={cutOff}>
                <TableCell className="tabular-nums">
                  {Math.round(cutOff * 100)}%
                  {cutOff === DECISION_RUBRIC_THRESHOLD && ' (live)'}
                </TableCell>
                <TableCell className="tabular-nums">
                  {formatAverage(total.found)} of {total.labeled}
                  <span className="block text-xs text-muted-foreground">
                    {formatRange(total.foundRange)}
                  </span>
                </TableCell>
                <TableCell className="tabular-nums">
                  {formatAverage(total.falseAlarms)} of {total.fine}
                  <span className="block text-xs text-muted-foreground">
                    {formatRange(total.falseAlarmsRange)}
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </tbody>
      </Table>
    </Card>
  );
}

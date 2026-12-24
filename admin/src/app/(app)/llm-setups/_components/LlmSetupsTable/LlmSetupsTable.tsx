import Link from 'next/link';
import type { ILlmModalityRoute } from '@shared-types';
import type { IAdminLlmSetupSummary } from '@admin/data/llm-setups';
import { Badge } from '@admin/components/ui/Badge';

export interface ILlmSetupsTableProps {
  setups: IAdminLlmSetupSummary[];
}

function summarizeRoutes(setup: IAdminLlmSetupSummary): string {
  const models = new Set<string>();

  const routes: ILlmModalityRoute[] = Object.values(setup.generationRoutes);
  if (setup.diagramQuizCriticRoute) routes.push(setup.diagramQuizCriticRoute);

  for (const route of routes) {
    const label = setup.connectionLabels[route.connectionId] ?? route.connectionId;
    models.add(`${label} / ${route.model}`);
  }

  if (models.size === 1) {
    return models.values().next().value ?? '—';
  }

  return `${models.size} distinct route configurations`;
}

export function LlmSetupsTable({ setups }: ILlmSetupsTableProps) {
  if (setups.length === 0) {
    return <p className="text-sm text-muted-foreground">No LLM setups yet.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-border bg-muted/50">
          <tr>
            <th className="px-4 py-3 font-medium" scope="col">Name</th>
            <th className="px-4 py-3 font-medium" scope="col">Generation routes</th>
            <th className="px-4 py-3 font-medium" scope="col">Groups</th>
            <th className="px-4 py-3 font-medium" scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {setups.map((setup) => (
            <tr key={setup.id} className="border-b border-border last:border-0">
              <td className="px-4 py-3">
                <Link href={`/llm-setups/${setup.id}`} className="font-medium text-primary hover:underline">
                  {setup.name}
                </Link>
              </td>
              <td className="px-4 py-3 text-muted-foreground">{summarizeRoutes(setup)}</td>
              <td className="px-4 py-3">{setup.referencedGroupCount}</td>
              <td className="px-4 py-3">
                {setup.providerWarnings.length > 0 ? (
                  <Badge variant="secondary">Provider warning</Badge>
                ) : (
                  <Badge variant="default">Ready</Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

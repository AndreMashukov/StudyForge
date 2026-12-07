import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { DirectoryTreeNode, InteractionStat } from '@shared-types';
import { Button } from '../../../../components/ui/Button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../../../components/ui/Tooltip';
import { formatStudyMinutes } from '../../utils/dashboardUtils';
import { directorySharePercentages } from './directorySharePercentages';
import { directoryShareLevel } from './directoryShareLevel';

const CHART_COLORS = [
  'rgb(99 102 241)', // primary
  'hsl(142, 71%, 45%)', // green
  'hsl(217, 91%, 60%)', // blue
  'hsl(38, 92%, 50%)', // amber
  'hsl(340, 82%, 52%)', // rose
  'hsl(174, 72%, 46%)', // teal
  'hsl(24, 95%, 53%)', // orange
  'hsl(280, 68%, 60%)', // violet
];

interface IDirectoryShareChart {
  stats: InteractionStat[];
  tree: DirectoryTreeNode[];
}

export const DirectoryShareChart = ({ stats, tree }: IDirectoryShareChart) => {
  const [folderId, setFolderId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const level = useMemo(
    () => directoryShareLevel(stats, tree, folderId),
    [stats, tree, folderId],
  );
  const rows = directorySharePercentages(level.rows);
  const { path } = level;
  const folderName = path.length ? path[path.length - 1].name : null;
  const handleOpenFolder = (id: string | null) => {
    setFolderId(id);
    setSelectedId(null);
  };
  const selected = rows.find((row) => row.directoryId === selectedId);
  let end = 0;
  const gradient = rows
    .map((row, index) => {
      const start = end;
      end += row.percentage;
      return `${CHART_COLORS[index % CHART_COLORS.length]} ${start}% ${end}%`;
    })
    .join(', ');

  const breadcrumb = path.length > 0 && (
    <nav
      aria-label="Directory Share path"
      className="mb-2 flex flex-wrap items-center gap-0.5 text-xs"
    >
      <Button
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs"
        onClick={() => handleOpenFolder(null)}
      >
        All
      </Button>
      {path.map((crumb, index) => {
        const isLast = index === path.length - 1;
        return (
          <span key={crumb.directoryId} className="flex items-center gap-0.5">
            <ChevronRight
              className="h-3 w-3 text-muted-foreground"
              aria-hidden="true"
            />
            {isLast ? (
              <span
                className="px-2 font-medium text-foreground"
                aria-current="page"
              >
                {crumb.name}
              </span>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => handleOpenFolder(crumb.directoryId)}
              >
                {crumb.name}
              </Button>
            )}
          </span>
        );
      })}
    </nav>
  );

  if (!rows.length)
    return (
      <>
        {breadcrumb}
        <p className="flex min-h-56 items-center justify-center text-sm text-muted-foreground">
          {folderName
            ? `No recorded activity in ${folderName} in this range.`
            : 'No recorded activity in this range.'}
        </p>
      </>
    );

  return (
    <TooltipProvider delayDuration={150}>
      {breadcrumb}
      <div className="flex min-h-64 flex-col items-center justify-center gap-7 py-4 sm:flex-row">
        <div
          className="relative flex h-44 w-44 shrink-0 items-center justify-center rounded-full"
          style={{ background: `conic-gradient(${gradient})` }}
          role="img"
          aria-label={`Directory share of recorded activity${folderName ? ` in ${folderName}` : ''}: ${rows.map((row) => `${row.name} ${row.percentageLabel}`).join(', ')}`}
        >
          <div className="absolute inset-6 rounded-full bg-card" />
          <div className="relative max-w-28 text-center text-xs leading-relaxed text-muted-foreground">
            {selected ? (
              <>
                <strong className="block text-2xl font-semibold text-foreground">
                  {selected.percentageLabel}
                </strong>
                {selected.name}
              </>
            ) : folderName ? (
              `Share of ${folderName}`
            ) : (
              <>
                Relative
                <br />
                activity share
              </>
            )}
          </div>
        </div>
        <div className="w-full min-w-0 flex-1 space-y-1.5">
          {rows.map((row, index) => (
            <Tooltip key={row.directoryId}>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  className="h-auto w-full justify-start gap-2 whitespace-normal px-1 py-1.5 text-left text-xs font-normal"
                  aria-label={
                    row.canDrill
                      ? `Open ${row.name}: ${row.percentageLabel}, ${formatStudyMinutes(row.value)}`
                      : `${row.name}: ${row.percentageLabel}, ${formatStudyMinutes(row.value)}`
                  }
                  aria-pressed={
                    row.canDrill ? undefined : row.directoryId === selectedId
                  }
                  onClick={() =>
                    row.canDrill
                      ? handleOpenFolder(row.directoryId)
                      : setSelectedId(row.directoryId)
                  }
                >
                  <span
                    className="h-2 w-2 shrink-0"
                    style={{
                      backgroundColor:
                        CHART_COLORS[index % CHART_COLORS.length],
                    }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">{row.name}</span>
                  <span className="shrink-0 font-medium">
                    {row.percentageLabel}
                    <span className="font-normal text-muted-foreground">
                      {' · '}
                      {formatStudyMinutes(row.value)}
                    </span>
                  </span>
                  {row.canDrill && (
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {row.name} · {row.percentageLabel} ·{' '}
                {formatStudyMinutes(row.value)}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground" role="status">
        {selected
          ? `${selected.name} · ${selected.percentageLabel} · ${formatStudyMinutes(selected.value)}.`
          : rows.some((row) => row.canDrill)
            ? 'Choose a directory to see its subfolders.'
            : 'Choose a directory to inspect its relative share.'}
      </p>
    </TooltipProvider>
  );
};

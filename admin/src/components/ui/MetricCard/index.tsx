import type { ReactNode } from 'react';
import { Card, CardContent } from '@admin/components/ui/Card';
import { ProgressBar } from '@admin/components/ui/ProgressBar';
import { cn } from '@study-forge/ui';

interface IMetricCardProps {
  label: string;
  value: ReactNode;
  detail?: string;
  icon?: ReactNode;
  progress?: { value: number; max: number };
  className?: string;
}

export function MetricCard({
  label,
  value,
  detail,
  icon,
  progress,
  className,
}: IMetricCardProps) {
  return (
    <Card className={cn('min-w-0', className)}>
      <CardContent className="flex h-full flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          {icon && (
            <span
              className="shrink-0 rounded-lg bg-muted p-2 text-muted-foreground [&>svg]:size-4"
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
        </div>
        <div className="text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
          {value}
        </div>
        {progress && <ProgressBar {...progress} label={label} />}
        {detail && (
          <p className="mt-auto text-xs text-muted-foreground">{detail}</p>
        )}
      </CardContent>
    </Card>
  );
}

import { cn } from '@study-forge/ui';

interface IProgressBarProps {
  value: number;
  max: number;
  label: string;
  className?: string;
}

export function ProgressBar({
  value,
  max,
  label,
  className,
}: IProgressBarProps) {
  const percentage =
    max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percentage)}
      className={cn(
        'h-1.5 overflow-hidden rounded-full bg-foreground/10',
        className,
      )}
    >
      <div
        className="h-full rounded-full bg-primary"
        style={{ width: `${percentage}%` }}
      />
    </div>
  );
}

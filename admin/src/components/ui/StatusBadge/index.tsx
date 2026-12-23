import { Badge } from '@admin/components/ui/Badge';
import { cn } from '@study-forge/ui';
import type { ReactNode } from 'react';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const tones: Record<StatusTone, string> = {
  success:
    'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warning:
    'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  danger: 'border-destructive/30 bg-destructive/10 text-destructive',
  info: 'border-primary/25 bg-primary/10 text-primary',
  neutral: 'border-border bg-muted text-muted-foreground',
};

interface IStatusBadgeProps {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}

export function StatusBadge({
  tone = 'neutral',
  children,
  className,
}: IStatusBadgeProps) {
  return (
    <Badge
      variant="outline"
      className={cn('gap-1.5 whitespace-nowrap', tones[tone], className)}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-current"
      />
      {children}
    </Badge>
  );
}

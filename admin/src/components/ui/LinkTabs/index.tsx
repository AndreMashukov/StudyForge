import Link from 'next/link';
import { cn } from '@study-forge/ui';
import type { ReactNode } from 'react';

interface ILinkTabsProps {
  label: string;
  tabs: { href: string; label: ReactNode; active: boolean }[];
}

export function LinkTabs({ label, tabs }: ILinkTabsProps) {
  return (
    <nav
      aria-label={label}
      className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-border/60 bg-muted/60 p-1"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? 'page' : undefined}
          className={cn(
            'rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            tab.active
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-background/50 hover:text-foreground',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

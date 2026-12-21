import { Suspense } from 'react';
import type { LlmProviderKind } from '@shared-types';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import { TableSkeleton } from '@admin/components/loading';
import { Button } from '@admin/components/ui/Button';
import { Card, CardContent } from '@admin/components/ui/Card';
import { Input } from '@admin/components/ui/Input';
import { readProviderRateCatalog } from '@admin/data/provider-rate-catalog';
import { cn } from '@admin/utils';
import { RateCatalogTable } from './_components/RateCatalogTable';

export const dynamic = 'force-dynamic';

const PROVIDER_KINDS: readonly LlmProviderKind[] = [
  'gemini',
  'openrouter',
  'minimax',
  'together',
];

interface IRateCatalogFilters {
  provider?: LlmProviderKind;
  query: string;
}

interface IRateCatalogPageProps {
  searchParams?: Promise<{ provider?: string; q?: string }>;
}

function isLlmProviderKind(value: string): value is LlmProviderKind {
  return PROVIDER_KINDS.some((kind) => kind === value);
}

function buildRateCatalogHref(filters: IRateCatalogFilters): string {
  const params = new URLSearchParams();
  if (filters.provider) {
    params.set('provider', filters.provider);
  }
  if (filters.query) {
    params.set('q', filters.query);
  }
  const search = params.toString();
  return search ? `/rate-catalog?${search}` : '/rate-catalog';
}

async function RateCatalogSection({ provider, query }: IRateCatalogFilters) {
  const entries = await readProviderRateCatalog();
  const normalizedQuery = query.toLowerCase();
  const filtered = entries.filter(
    (entry) =>
      (!provider || entry.providerKind === provider) &&
      (!normalizedQuery || entry.model.toLowerCase().includes(normalizedQuery)),
  );

  return (
    <Card>
      <CardContent className="pt-6">
        <p className="mb-4 text-xs text-muted-foreground">
          Firestore providerRateCatalog. Synced from provider list-models
          responses when you test or save a{' '}
          <a className="underline" href="/provider-connections">
            provider connection
          </a>
          .
        </p>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rate catalog documents yet. Test or save a provider connection to
            sync Together, OpenRouter, Gemini, and MiniMax rates into Firestore.
          </p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rates match these filters.{' '}
            <a className="underline" href="/rate-catalog">
              Clear filters
            </a>
          </p>
        ) : (
          <>
            <p className="mb-2 text-sm text-muted-foreground">
              {filtered.length.toLocaleString()} of{' '}
              {entries.length.toLocaleString()} rates
            </p>
            <RateCatalogTable entries={filtered} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default async function RateCatalogPage({
  searchParams,
}: IRateCatalogPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const requestedProvider = resolvedSearchParams.provider?.trim() ?? '';
  const provider = isLlmProviderKind(requestedProvider)
    ? requestedProvider
    : undefined;
  const query = resolvedSearchParams.q?.trim() ?? '';

  const providerChips: Array<{
    label: string;
    provider?: LlmProviderKind;
  }> = [
    { label: 'All' },
    ...PROVIDER_KINDS.map((kind) => ({ label: kind, provider: kind })),
  ];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Rate catalog"
        description="Per-model provider rates used to estimate provider costs."
      />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          {providerChips.map((chip) => (
            <a
              key={chip.label}
              href={buildRateCatalogHref({ provider: chip.provider, query })}
              aria-current={chip.provider === provider ? 'page' : undefined}
              className={cn(
                'rounded-md border px-3 py-1.5 text-sm',
                chip.provider === provider
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {chip.label}
            </a>
          ))}
        </div>

        <form
          method="get"
          action="/rate-catalog"
          className="flex w-full max-w-sm gap-2"
        >
          {provider ? (
            <input type="hidden" name="provider" value={provider} />
          ) : null}
          <Input
            name="q"
            defaultValue={query}
            placeholder="Search models"
            aria-label="Search models"
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
      </div>

      <Suspense
        key={`${provider ?? 'all'}:${query}`}
        fallback={<TableSkeleton columns={8} />}
      >
        <RateCatalogSection provider={provider} query={query} />
      </Suspense>
    </div>
  );
}

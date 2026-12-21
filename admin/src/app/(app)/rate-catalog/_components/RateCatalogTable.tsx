import type { IProviderRateCatalogEntry } from '@shared-types';
import {
  GEMINI_TTS_PRICING_URL,
  MINIMAX_PRICING_URL,
} from '@study-forge/provider-pricing';

/** Pricing pages shown by name instead of as a raw URL. */
const SOURCE_LINK_LABELS: Record<string, string> = {
  [GEMINI_TTS_PRICING_URL]: 'Google standard',
  [MINIMAX_PRICING_URL]: 'MiniMax pay-as-you-go',
};

function formatUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(value);
}

function formatRate(value?: number): string {
  if (value === undefined) {
    return 'N/A';
  }
  return formatUsd(value);
}

export interface IRateCatalogTableProps {
  entries: IProviderRateCatalogEntry[];
}

export function RateCatalogTable({ entries }: IRateCatalogTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th className="py-2 pr-4 font-medium">Provider</th>
            <th className="py-2 pr-4 font-medium">Model</th>
            <th className="py-2 pr-4 font-medium">Meter</th>
            <th className="py-2 pr-4 font-medium">Input / 1M</th>
            <th className="py-2 pr-4 font-medium">Output / 1M</th>
            <th className="py-2 pr-4 font-medium">Cached / 1M</th>
            <th className="py-2 pr-4 font-medium">Effective from (UTC)</th>
            <th className="py-2 pr-4 font-medium">Source</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id} className="border-b border-border/60">
              <td className="py-2 pr-4 font-mono text-xs">
                {entry.providerKind}
              </td>
              <td className="py-2 pr-4 font-mono text-xs">{entry.model}</td>
              <td className="py-2 pr-4">{entry.meter}</td>
              <td className="py-2 pr-4">
                {entry.meter === 'image_megapixel'
                  ? formatRate(entry.imageUsdPerMegapixel)
                  : formatRate(entry.inputUsdPer1M)}
              </td>
              <td className="py-2 pr-4">{formatRate(entry.outputUsdPer1M)}</td>
              <td className="py-2 pr-4">
                {formatRate(entry.cachedInputUsdPer1M)}
              </td>
              <td className="py-2 pr-4 text-muted-foreground">
                {entry.effectiveFrom ?? '—'}
              </td>
              <td className="py-2 pr-4 text-muted-foreground">
                {entry.source && SOURCE_LINK_LABELS[entry.source] ? (
                  <a className="underline" href={entry.source}>
                    {SOURCE_LINK_LABELS[entry.source]}
                  </a>
                ) : (
                  (entry.source ?? 'N/A')
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

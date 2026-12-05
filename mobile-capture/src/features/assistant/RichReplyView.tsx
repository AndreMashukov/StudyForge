import type { ReactNode } from 'react';
import { EmbedWebView } from './EmbedWebView';

/**
 * One agent reply with tables, diagrams, formulas or plots, drawn by the web
 * app's embed page. The native `fallback` shows until the page reports its
 * height, and stays if the page fails to load (for example offline).
 */
export function RichReplyView({
  markdown,
  fallback,
}: {
  markdown: string;
  fallback: ReactNode;
}) {
  return (
    <EmbedWebView
      payload={{ markdown, theme: 'light', format: 'markdown' }}
      fallback={fallback}
    />
  );
}

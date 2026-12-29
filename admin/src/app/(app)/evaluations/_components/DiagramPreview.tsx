'use client';

import { useEffect, useId, useState } from 'react';
import { Button } from '@admin/components/ui/Button';
import { Card, CardContent } from '@admin/components/ui/Card';
import { Badge } from '@admin/components/ui/Badge';
import {
  ChevronDown,
  LoaderCircle,
  Network,
  TriangleAlert,
} from 'lucide-react';
import { cn } from '@study-forge/ui';
import { serializeMermaidSvg } from './svg-image';

let renderQueue = Promise.resolve();
let initialized = false;

/** Shrinking a large diagram any further would make its labels too small to read. */
const MIN_LARGE_SCALE = 0.6;

interface IMermaidOptionProps {
  source: string;
  label: string;
  isLarge?: boolean;
}

function MermaidOption({ source, label, isLarge }: IMermaidOptionProps) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [image, setImage] = useState<string>();
  const [minWidth, setMinWidth] = useState<number>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setImage(undefined);
    setFailed(false);
    const rendering = renderQueue.then(async () => {
      if (!active) return;
      const { default: mermaid } = await import('mermaid');
      if (!initialized) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'neutral',
          // Otherwise an invalid diagram leaves an error graphic at the end of the page.
          suppressErrorRendering: true,
        });
        initialized = true;
      }
      const { svg } = await mermaid.render(`eval-${id}`, source);
      if (active)
        setImage(
          `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serializeMermaidSvg(svg))}`,
        );
    });
    renderQueue = rendering.catch(() => undefined);
    rendering.catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [source, id]);
  return (
    <div className="flex min-h-44 overflow-auto rounded-xl bg-white p-3 text-xs text-slate-600 *:m-auto">
      {failed ? (
        <span role="alert" className="flex items-center gap-2">
          <TriangleAlert className="size-4" aria-hidden="true" /> Unable to
          render diagram
        </span>
      ) : image ? (
        <img
          src={image}
          alt={`Diagram option ${label}`}
          onError={() => setFailed(true)}
          onLoad={({ currentTarget }) =>
            setMinWidth(
              isLarge
                ? currentTarget.naturalWidth * MIN_LARGE_SCALE
                : undefined,
            )
          }
          style={{ minWidth }}
          className={cn('max-w-full object-contain', !isLarge && 'max-h-96')}
        />
      ) : (
        <span role="status" className="flex items-center gap-2">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />{' '}
          Rendering…
        </span>
      )}
    </div>
  );
}

interface IDiagramGridProps {
  diagrams: string[];
  storedAnswer?: string;
  judgeAnswer?: string;
  id?: string;
  /** One diagram per row, with labels that stay readable. */
  isLarge?: boolean;
}

export function DiagramGrid({
  diagrams,
  storedAnswer,
  judgeAnswer,
  id,
  isLarge,
}: IDiagramGridProps) {
  return (
    <div id={id} className={cn('grid gap-3', !isLarge && 'lg:grid-cols-2')}>
      {diagrams.map((source, index) => {
        const letter = 'ABCD'[index] ?? String(index + 1);
        return (
          <Card
            key={index}
            className={cn(
              'min-w-0 rounded-xl',
              letter === judgeAnswer && 'border-primary/60',
            )}
          >
            <CardContent className="space-y-3 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-sm font-semibold">
                  {letter}
                </span>
                {letter === storedAnswer && (
                  <Badge variant="outline">Stored key</Badge>
                )}
                {letter === judgeAnswer && (
                  <Badge variant="default">Judge choice</Badge>
                )}
              </div>
              <MermaidOption source={source} label={letter} isLarge={isLarge} />
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                  Mermaid source
                </summary>
                <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-muted p-3">
                  {source}
                </pre>
              </details>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function DiagramPreview(
  props: Omit<IDiagramGridProps, 'id' | 'isLarge'>,
) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={() => setExpanded(!expanded)}
      >
        <Network className="mr-2 size-4" aria-hidden="true" />{' '}
        {expanded
          ? 'Hide diagrams'
          : `Inspect ${props.diagrams.length} diagrams`}
        <ChevronDown
          className={cn(
            'ml-2 size-4 transition-transform',
            expanded && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </Button>
      {expanded && <DiagramGrid id={contentId} {...props} />}
    </div>
  );
}

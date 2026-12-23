'use client';

import { useEffect, useId, useState } from 'react';
import { Button } from '@admin/components/ui/Button';
import { serializeMermaidSvg } from './svg-image';

let renderQueue = Promise.resolve();
let initialized = false;

function MermaidOption({ source, label }: { source: string; label: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [image, setImage] = useState<string>();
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
    <div className="min-h-24 flex items-center justify-center overflow-auto rounded bg-white p-2 text-xs text-slate-600">
      {failed ? (
        <span role="alert">Unable to render diagram</span>
      ) : image ? (
        <img
          src={image}
          alt={`Diagram option ${label}`}
          onError={() => setFailed(true)}
          className="max-w-full max-h-80 object-contain"
        />
      ) : (
        <span>Rendering…</span>
      )}
    </div>
  );
}

export function DiagramPreview({
  diagrams,
  storedAnswer,
  judgeAnswer,
}: {
  diagrams: string[];
  storedAnswer: string;
  judgeAnswer?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? 'Hide diagrams' : 'Inspect diagrams'}
      </Button>
      {expanded && (
        <div className="grid gap-3 md:grid-cols-2">
          {diagrams.map((source, index) => {
            const letter = 'ABCD'[index] ?? String(index + 1);
            return (
              <div
                key={index}
                className="min-w-0 rounded-lg border border-border p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold">{letter}</span>
                  {letter === storedAnswer && (
                    <span className="rounded bg-emerald-500/10 px-2 py-1 text-xs text-emerald-600 dark:text-emerald-400">
                      Stored key
                    </span>
                  )}
                  {letter === judgeAnswer && (
                    <span className="rounded bg-primary/10 px-2 py-1 text-xs text-primary">
                      Judge choice
                    </span>
                  )}
                </div>
                <MermaidOption source={source} label={letter} />
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">
                    Mermaid source
                  </summary>
                  <pre className="mt-2 whitespace-pre-wrap break-words">
                    {source}
                  </pre>
                </details>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

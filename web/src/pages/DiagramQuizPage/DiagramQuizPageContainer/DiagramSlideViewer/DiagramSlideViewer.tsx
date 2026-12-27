import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minimize2 } from 'lucide-react';
import { Card } from '../../../../components/ui/Card';
import { Button } from '../../../../components/ui/Button';
import { MermaidDiagram } from '../../../../components/MermaidDiagram';
import { MathText } from '../../../../components/MathText';
import { cn } from '../../../../lib/utils';
import { neutralizeMermaidQuizStyles } from '../../../../utils/neutralizeMermaidQuizStyles';
import { IDiagramSlideViewer } from './IDiagramSlideViewer';

const LABELS = ['A', 'B', 'C', 'D'];

export const DiagramSlideViewer: React.FC<IDiagramSlideViewer> = ({
  diagrams,
  questionText,
  currentIndex,
  onPrev,
  onNext,
  onDotClick,
  className,
}) => {
  const fullscreenRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const visibleDiagrams = diagrams.slice(0, 4);
  const safeIndex = Math.max(0, Math.min(currentIndex, visibleDiagrams.length - 1));

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === fullscreenRef.current);
      setFullscreenError(null);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const handleExitFullscreen = async () => {
    try {
      await document.exitFullscreen();
    } catch {
      setFullscreenError('Unable to exit fullscreen.');
    }
  };

  return (
    <div className={cn('space-y-3', className)}>
      <div
        ref={fullscreenRef}
        className={cn(
          'relative',
          isFullscreen && 'flex h-screen w-screen flex-col overflow-hidden bg-background'
        )}
      >
        {/* Phones in landscape are about 320 to 430px high, so the diagram needs most of it. */}
        {isFullscreen ? (
          <div className="shrink-0 border-b border-border px-4 py-3 [@media(max-height:500px)]:py-1.5">
            <details open className="group">
              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
                Question
              </summary>
              <div className="mt-1 max-h-[35vh] overflow-auto whitespace-pre-wrap text-sm leading-snug [@media(max-height:500px)]:max-h-[20vh]">
                <MathText text={questionText} />
              </div>
            </details>
          </div>
        ) : (
          <div className="absolute left-3 top-3 z-10 rounded-md border border-border bg-background/90 px-2 py-1 text-xs font-semibold text-primary backdrop-blur">
            Option {LABELS[safeIndex]}
          </div>
        )}
        <Card
          className={cn(
            'overflow-hidden border-2',
            isFullscreen && 'min-h-0 flex-1 rounded-none border-0'
          )}
        >
          <div
            className={cn(
              'relative aspect-video w-full min-h-[200px]',
              isFullscreen && 'aspect-auto h-full min-h-0'
            )}
          >
            {/*
              Mount only the visible option. Pre-mounting A–D with `invisible`
              races Mermaid's non-concurrent renderer and can leave a stuck
              error/blank until a hard reload remounts the page.
            */}
            <div className="absolute inset-0">
              <MermaidDiagram
                key={`${safeIndex}:${visibleDiagrams[safeIndex] ?? ''}`}
                code={neutralizeMermaidQuizStyles(visibleDiagrams[safeIndex] ?? '')}
                className="h-full max-h-none min-h-0 border-0 bg-transparent"
                enableWheelZoom={false}
                fullscreenTargetRef={fullscreenRef}
              />
            </div>
          </div>
        </Card>
        {isFullscreen && (
          <div className="shrink-0 space-y-2 border-t border-border px-4 py-3 [@media(max-height:500px)]:py-1">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div className="col-start-2 flex items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={onPrev}
                  disabled={safeIndex === 0}
                  aria-label="Previous diagram"
                >
                  <ChevronLeft className="h-5 w-5" />
                </Button>
                <span className="text-sm font-semibold text-primary" aria-live="polite">
                  Option {LABELS[safeIndex]}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={onNext}
                  disabled={safeIndex >= visibleDiagrams.length - 1}
                  aria-label="Next diagram"
                >
                  <ChevronRight className="h-5 w-5" />
                </Button>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="justify-self-end"
                onClick={handleExitFullscreen}
                aria-label="Exit fullscreen"
                title="Exit fullscreen"
              >
                <Minimize2 className="h-4 w-4" />
              </Button>
            </div>
            {fullscreenError && (
              <p className="text-center text-xs text-destructive" role="status">
                {fullscreenError}
              </p>
            )}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
        <Button
          type="button"
          variant="outline"
          onClick={onPrev}
          disabled={safeIndex === 0}
          className="px-3 sm:px-4"
        >
          <ChevronLeft size={20} />
          <span className="ml-1 hidden sm:inline">Prev</span>
        </Button>
        <div className="flex flex-wrap justify-center gap-1.5">
          {visibleDiagrams.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onDotClick(i)}
              aria-label={`Show diagram ${LABELS[i]}`}
              className={cn(
                'h-2.5 w-2.5 rounded-full transition-colors',
                i === safeIndex ? 'bg-primary' : 'bg-muted hover:bg-muted-foreground/30'
              )}
            />
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={onNext}
          disabled={safeIndex >= visibleDiagrams.length - 1}
          className="px-3 sm:px-4"
        >
          <span className="mr-1 hidden sm:inline">Next</span>
          <ChevronRight size={20} />
        </Button>
      </div>
    </div>
  );
};

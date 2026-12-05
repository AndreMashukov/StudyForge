import React, { useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { repairMathText, splitMathText } from '@shared-types';
import { cn } from '../../lib/utils';
import type { IMathText } from './IMathText';

/** KaTeX HTML for one formula. A bad formula renders its source in red, never throws. */
export function renderMathToHtml(tex: string, display: boolean): string {
  return katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    strict: 'ignore',
    output: 'htmlAndMathml',
  });
}

/**
 * Quiz text with formulas drawn (ADR 021). Display only: the stored text is not
 * changed, so grading still compares the original strings. Text without a
 * formula comes back as the plain string, so most quizzes render as before.
 */
export const MathText: React.FC<IMathText> = ({ text, className }) => {
  const segments = useMemo(
    () => splitMathText(repairMathText(text)),
    [text],
  );

  if (segments.every((segment) => segment.kind === 'text')) {
    return <>{segments.map((segment) => segment.value).join('')}</>;
  }

  return (
    <span className={className}>
      {segments.map((segment, index) =>
        segment.kind === 'text' ? (
          <React.Fragment key={index}>{segment.value}</React.Fragment>
        ) : (
          <span
            key={index}
            className={cn(
              segment.display && 'my-1 block max-w-full overflow-x-auto',
            )}
            dangerouslySetInnerHTML={{
              __html: renderMathToHtml(segment.value, segment.display),
            }}
          />
        ),
      )}
    </span>
  );
};

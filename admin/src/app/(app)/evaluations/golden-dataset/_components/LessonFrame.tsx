import type { IArtifactGoldenContent } from '@shared-types/artifact-golden-cases';

const LESSON_STYLE = `
  :root { color-scheme: light; }
  body { margin: 0; padding: 0 1.25rem 1.25rem; font: 0.9375rem/1.6 system-ui, sans-serif; overflow-wrap: anywhere; }
  h1, h2, h3, h4 { line-height: 1.3; }
  img { max-width: 100%; height: auto; }
  pre, .markdown { white-space: pre-wrap; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid; padding: 0.25rem 0.5rem; text-align: left; }
`;

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
}

interface ILessonFrameProps {
  lessons: IArtifactGoldenContent['lessons'];
}

/** The sandbox keeps a learner's HTML from running scripts or reaching the admin app. */
export function LessonFrame({ lessons }: ILessonFrameProps) {
  const body = lessons
    .map(
      ({ title, content, contentFormat }) =>
        `<h1>${escapeHtml(title)}</h1>${
          contentFormat === 'html'
            ? content
            : `<div class="markdown">${escapeHtml(content)}</div>`
        }`,
    )
    .join('<hr>');
  return (
    <iframe
      title="Lesson"
      sandbox=""
      srcDoc={`<!doctype html><meta charset="utf-8"><style>${LESSON_STYLE}</style>${body}`}
      className="min-h-0 w-full flex-1 bg-white"
    />
  );
}

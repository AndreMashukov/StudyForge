import type { DocumentVoiceQuizAnswer } from '@shared-types';
import { Button } from '../../../../components/ui/Button';

interface IVoiceQuizRecap {
  answers: DocumentVoiceQuizAnswer[];
  documentContent: HTMLElement | null;
  endsCall: boolean;
  onReviewSection: (section: HTMLElement) => void;
}

function normalizeHeading(heading: string) {
  return heading.trim().replace(/\s+/g, ' ').toLowerCase();
}

function findSection(content: HTMLElement | null, heading?: string) {
  if (!heading || !content) return;
  const normalized = normalizeHeading(heading);
  const headings = content.querySelectorAll<HTMLElement>(
    'h1, h2, h3, h4, h5, h6',
  );
  const matches = Array.from(headings).filter(
    (element) =>
      !element.closest('[hidden]') &&
      normalizeHeading(element.textContent ?? '') === normalized,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export const VoiceQuizRecap = ({
  answers,
  documentContent,
  endsCall,
  onReviewSection,
}: IVoiceQuizRecap) => (
  <section aria-label="Quiz recap" className="space-y-3 rounded-lg border p-3">
    <h3 className="text-sm font-semibold">Quiz recap</h3>
    <ul className="space-y-3">
      {answers.map((answer) => {
        const section = findSection(documentContent, answer.sectionHeading);

        return (
          <li key={answer.questionNumber} className="space-y-1 text-sm">
            <p className="break-words font-medium">{answer.topic}</p>
            <p className="break-words text-muted-foreground">
              <span className="font-medium text-foreground">
                {answer.outcome === 'understood' ? 'Understood. ' : 'Review. '}
              </span>
              {answer.feedback}
            </p>
            {section ? (
              <Button
                type="button"
                variant="link"
                className="h-auto max-w-full whitespace-normal px-0 text-left"
                onClick={() => onReviewSection(section)}
              >
                {endsCall
                  ? `End call and review ${section.textContent}`
                  : section.textContent}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  </section>
);

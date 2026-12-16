import { findVoiceSection } from '@studyforge/client-data/voice-study/voiceSectionMatching';
import type { DocumentVoiceQuizAnswer } from '@shared-types';
import { Button } from '../../../../components/ui/Button';

interface IVoiceQuizRecap {
  answers: DocumentVoiceQuizAnswer[];
  documentContent: HTMLElement | null;
  endsCall: boolean;
  onReviewSection: (section: HTMLElement) => void;
}

function findSection(content: HTMLElement | null, heading?: string) {
  if (!content || !heading) return;
  const visibleHeadings = Array.from(
    content.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'),
  ).filter((element) => !element.closest('[hidden]'));
  return findVoiceSection(
    visibleHeadings,
    (element) => element.textContent ?? '',
    heading,
  );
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

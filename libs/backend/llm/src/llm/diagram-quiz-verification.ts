import type { DiagramQuizQuestion, IArtifactCriticResult } from '@shared-types';
import { z } from 'zod';
import { selectDiagramQuizSourcePassages } from './diagram-quiz-source-passages';
import { JsonSanitizer } from './json-sanitizer';

const LETTERS = ['A', 'B', 'C', 'D'] as const;
const optionVerdict = z.enum(['supported', 'contradicted', 'unclear']);
const responseSchema = z.object({
  items: z.array(
    z.object({
      questionId: z.string(),
      options: z.object({
        A: optionVerdict,
        B: optionVerdict,
        C: optionVerdict,
        D: optionVerdict,
      }),
      sourceQuote: z.string(),
      sourceSupport: z.enum(['explicit', 'inferred', 'unsupported']),
      inference: z.string().nullish(),
      distractorIssues: z.array(z.object({
        option: z.enum(LETTERS),
        excerpt: z.string().trim().min(3).max(400),
        reason: z.string().trim().min(1),
      })).max(4),
      issue: z.string().nullish(),
    }),
  ),
});

export function buildDiagramQuizVerificationItems(
  source: string,
  questions: readonly DiagramQuizQuestion[],
) {
  return questions.map((question, index) => ({
    questionId: `quiz_item_${index + 1}`,
    stem: question.question,
    options: Object.fromEntries(
      LETTERS.map((letter, option) => [letter, question.diagrams[option]]),
    ),
    sourcePassages: selectDiagramQuizSourcePassages(
      source,
      [question.question, ...question.diagrams].join(' '),
    ),
  }));
}

function normalizeQuote(text: string): string {
  return text.replace(/`/g, '').replace(/["'“”‘’]/g, "'").replace(/\s+/g, ' ').trim();
}

function parseCriticJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  try {
    return JSON.parse(text);
  } catch {
    const cleaned = JsonSanitizer.applyStateBased(
      JsonSanitizer.applyComprehensiveCleanup(
        JsonSanitizer.sanitizeJsonText(JsonSanitizer.initialCleanup(raw)),
      ),
    );
    return JSON.parse(cleaned);
  }
}

export function verifyDiagramQuizCriticResponse(
  raw: string,
  source: string,
  questions: readonly DiagramQuizQuestion[],
): IArtifactCriticResult {
  const response = responseSchema.parse(parseCriticJson(raw));
  const requested = buildDiagramQuizVerificationItems(source, questions);
  const byId = new Map(response.items.map((item) => [item.questionId, item]));
  if (
    !requested.length ||
    byId.size !== response.items.length ||
    byId.size !== requested.length
  ) {
    throw new Error(
      'Critic verification did not return one result per diagram quiz question',
    );
  }

  const items = requested.map(
    (
      { questionId, sourcePassages },
      itemIndex,
    ): IArtifactCriticResult['items'][number] => {
      const item = byId.get(questionId);
      if (!item)
        throw new Error(
          'Critic verification returned an unexpected question ID',
        );
      const supported = LETTERS.filter(
        (letter) => item.options[letter] === 'supported',
      );
      const unclear = LETTERS.filter(
        (letter) => item.options[letter] === 'unclear',
      );
      const stored = LETTERS[questions[itemIndex].correctAnswer];
      const quote = normalizeQuote(item.sourceQuote);
      const issues: string[] = [];
      if (supported.length !== 1 || unclear.length) {
        issues.push(
          `Provide exactly one supported diagram and three contradicted alternatives. Supported: ${supported.join(', ') || 'none'}. Unclear: ${unclear.join(', ') || 'none'}.`,
        );
      } else if (supported[0] !== stored) {
        issues.push(
          `The source supports option ${supported[0]}, while the stored key is ${stored ?? 'invalid'}. Verify and repair the key or diagrams.`,
        );
      }
      if (
        quote.length < 12 ||
        !sourcePassages.some((passage) =>
          normalizeQuote(passage).includes(quote),
        )
      ) {
        issues.push(
          'The reviewer did not cite a matching excerpt from the supplied source. Ground the question and diagrams in a specific passage.',
        );
      }
      if (item.sourceSupport === 'unsupported' ||
          (item.sourceSupport === 'inferred' && !item.inference?.trim())) {
        issues.push('Ground the keyed diagram in the supplied passage. Name the facts that establish any inference and remove assumptions the source cannot support.');
      }
      for (const { option, excerpt, reason } of item.distractorIssues) {
        const diagram = questions[itemIndex].diagrams[LETTERS.indexOf(option)];
        const citedText = normalizeQuote(excerpt);
        if (citedText.length < 3 || !normalizeQuote(diagram).includes(citedText)) {
          throw new Error('Critic cited text outside the flagged diagram');
        }
        issues.push(`Option ${option} gives away the answer or is an implausible distractor. ${Array.from(reason).slice(0, 240).join('')}`);
      }
      const note = item.issue?.trim();
      if (issues.length && note) issues.push(Array.from(note).slice(0, 400).join(''));
      return { itemIndex, severity: issues.length ? 'blocker' : 'ok', issues };
    },
  );
  return {
    overallVerdict: items.every((item) => item.severity === 'ok')
      ? 'pass'
      : 'revise',
    items,
  };
}

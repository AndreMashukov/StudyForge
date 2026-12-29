import { describe, expect, it } from 'vitest';
import {
  artifactGoldenLabelSchema,
  deriveGoldenChecks,
  joinLessonTexts,
  type IArtifactGoldenLabel,
} from './artifact-golden-cases';

const sound: IArtifactGoldenLabel = {
  rightOptions: ['B'],
  tooEasyOptions: [],
  giveawayOptions: [],
  badHint: false,
  breaksInstructions: false,
  unclearQuestion: false,
  note: '',
};
/** The stored key is B. */
const content = {
  question: {
    question: 'Which path does the request take?',
    diagrams: ['A', 'B', 'C', 'D'],
    correctAnswer: 1,
    hint: 'Look at the cache.',
  },
  instructions: 'Use short labels.',
};
const failedChecks = (label: Partial<IArtifactGoldenLabel>) =>
  Object.entries(deriveGoldenChecks({ ...sound, ...label }, content))
    .filter(([, outcome]) => outcome === 'fail')
    .map(([check]) => check);

describe('deriveGoldenChecks', () => {
  it('passes every check of a sound question', () => {
    expect(deriveGoldenChecks(sound, content)).toEqual({
      source_grounding: 'pass',
      unique_answer: 'pass',
      distractor_quality: 'pass',
      visual_clues: 'pass',
      instruction_adherence: 'pass',
      hint_quality: 'pass',
      pedagogical_quality: 'pass',
    });
  });

  it.each([
    ['another option is right', ['C'], ['source_grounding']],
    ['the key and another option are right', ['B', 'C'], ['unique_answer']],
    [
      'only other options are right',
      ['A', 'C'],
      ['source_grounding', 'unique_answer'],
    ],
    ['no option is right', [], ['source_grounding', 'unique_answer']],
  ] as const)('judges the stored key when %s', (_name, options, failed) => {
    expect(failedChecks({ rightOptions: [...options] })).toEqual(failed);
  });

  it.each([
    ['tooEasyOptions', ['D'], 'distractor_quality'],
    ['giveawayOptions', ['B'], 'visual_clues'],
    ['breaksInstructions', true, 'instruction_adherence'],
    ['badHint', true, 'hint_quality'],
    ['unclearQuestion', true, 'pedagogical_quality'],
  ] as const)('maps %s to one check', (field, value, check) => {
    expect(failedChecks({ [field]: value })).toEqual([check]);
  });

  it('leaves out the checks that do not apply', () => {
    const checks = deriveGoldenChecks(sound, {
      question: { ...content.question, hint: undefined },
      instructions: '\n\n',
    });
    expect(checks).not.toHaveProperty('hint_quality');
    expect(checks).not.toHaveProperty('instruction_adherence');
    expect(Object.keys(checks)).toHaveLength(5);
  });

  it('says nothing when the labeler cannot tell', () => {
    expect(
      deriveGoldenChecks({ ...sound, rightOptions: null }, content),
    ).toEqual({});
  });
});

describe('joinLessonTexts', () => {
  it('still gives the text that stored evaluations have a hash of', () => {
    const html = `<html><head><title>Tea</title></head><body>
<h2>How to brew</h2><ul><li>Boil &amp; pour</li><li>Wait</li></ul>
<pre><code class="language-mermaid">flowchart LR
  A --&gt; B</code></pre>
<p>Use <b>fresh</b> water.</p><script>track()</script></body></html>`;
    expect(
      joinLessonTexts([
        { content: html, contentFormat: 'html' },
        { content: '# Cups\n\n<b>as is</b>', contentFormat: 'markdown' },
      ]),
    ).toBe(
      '## How to brew - Boil & pour - Wait [Mermaid diagram] flowchart LR A --> B Use fresh water.\n\n---\n\n# Cups\n\n<b>as is</b>',
    );
  });
});

describe('artifactGoldenLabelSchema', () => {
  it('requires an answer about the right option', () => {
    const unanswered = { ...sound, rightOptions: undefined };
    expect(artifactGoldenLabelSchema.safeParse(unanswered).success).toBe(false);
    expect(artifactGoldenLabelSchema.safeParse(sound).success).toBe(true);
  });

  it('rejects options that a quiz does not have', () => {
    expect(
      artifactGoldenLabelSchema.safeParse({ ...sound, tooEasyOptions: ['E'] })
        .success,
    ).toBe(false);
  });
});

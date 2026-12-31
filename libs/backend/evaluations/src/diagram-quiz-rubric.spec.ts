import { logger } from 'firebase-functions/v2';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DIAGRAM_QUIZ_RUBRIC_CRITERIA } from '@shared-types/diagram-quiz-rubric-wording';
import {
  buildDiagramQuizRubricItem,
  diagramQuizGateRubricAnswers,
  mergeQuizRubricAnswers,
  requestDiagramQuizRubric,
  verifyDiagramQuizRubric,
} from './diagram-quiz-rubric';
import { evaluateCriticMisses } from './evaluate-diagram-quiz';
import { ARTIFACT_PIPELINE_STATE_KEYS } from '@study-forge/backend-artifacts/artifact-pipeline-state-keys';

const tcpSource = [
  'The client sends a SYN segment. The server replies with SYN-ACK. The client finishes with an ACK.',
  'If the window drops to zero, the sender periodically sends window probes until the receiver opens the window again.',
  'One side sends FIN; the other replies ACK. The second side sends its own FIN and the first side replies ACK, then enters TIME-WAIT.',
];
const memorySource =
  'Vector retrieval retrieves similar chunks and can lose relations. Graph memory retrieves facts and principles and requires maintenance.';
const handshake = buildDiagramQuizRubricItem(
  'tcp-1',
  0,
  {
    question: 'Which diagram shows the handshake?',
    diagrams: ['SYN', 'SYN-ACK', 'SYN → SYN-ACK → ACK', 'ACK'],
    correctAnswer: 2,
  },
  tcpSource.join(' '),
);
const probe = buildDiagramQuizRubricItem(
  'tcp-3',
  2,
  {
    question: 'Which diagram shows flow control at a zero window?',
    diagrams: [
      'S -->|window probe 🔍| R',
      'S -->|FIN| R',
      'R -->|window probe 🔍| S',
      'R -->|window opens| S',
    ],
    correctAnswer: 0,
  },
  tcpSource.join(' '),
);
const teardown = buildDiagramQuizRubricItem(
  'tcp-4',
  3,
  {
    question: 'Which diagram shows an orderly close?',
    diagrams: [
      'FIN → ACK → FIN → ACK → TIME-WAIT',
      'ACK → FIN',
      'FIN → ACK',
      'FIN → ACK → FIN → ACK → SYN-SENT',
    ],
    correctAnswer: 0,
  },
  tcpSource.join(' '),
);
const association = buildDiagramQuizRubricItem(
  'memory-1',
  4,
  {
    question:
      'Which diagram matches memory strategies to retrieval units and weaknesses?',
    diagrams: [
      'Vector --> Facts',
      'Similar chunks --> Vector',
      'Vector --> Similar chunks',
      'Graph --> Similar chunks',
    ],
    correctAnswer: 2,
  },
  memorySource,
);

function passChecks(sourceExcerpt: string) {
  return {
    grounding: { support: 'explicit', sourceExcerpt },
    checks: { source_grounding: { verdict: 'pass' } },
  };
}

describe('diagram quiz rubric regression cases', () => {
  it('preserves the grounded TCP handshake and close while flagging weak distractors and an icon cue', () => {
    const { quality, sourceAssessments } = verifyDiagramQuizRubric(
      {
        items: [
          { questionId: 'tcp-1', ...passChecks(tcpSource[0]) },
          {
            questionId: 'tcp-3',
            grounding: { support: 'explicit', sourceExcerpt: tcpSource[1] },
            checks: {
              source_grounding: { verdict: 'pass' },
              distractor_quality: {
                verdict: 'fail',
                explanation:
                  'FIN belongs to teardown and is easy to eliminate in a probe question.',
                optionExcerpts: [{ option: 'B', excerpt: 'S -->|FIN| R' }],
                sourceExcerpt: tcpSource[1],
              },
              visual_clues: {
                verdict: 'fail',
                explanation:
                  'The probe is marked with an icon that the throwaway option lacks.',
                optionExcerpts: [
                  { option: 'A', excerpt: 'window probe 🔍' },
                  { option: 'B', excerpt: '|FIN|' },
                ],
              },
            },
          },
          {
            questionId: 'tcp-4',
            grounding: { support: 'explicit', sourceExcerpt: tcpSource[2] },
            checks: {
              source_grounding: { verdict: 'pass' },
              distractor_quality: {
                verdict: 'fail',
                explanation:
                  'SYN-SENT is an opening state in an otherwise complete teardown.',
                optionExcerpts: [{ option: 'D', excerpt: 'SYN-SENT' }],
                sourceExcerpt: tcpSource[2],
              },
            },
          },
        ],
      },
      [handshake, probe, teardown],
      '',
    );

    expect(quality.source_grounding.choice).toBe('pass');
    expect(sourceAssessments.map(({ support }) => support)).toEqual([
      'explicit',
      'explicit',
      'explicit',
    ]);
    expect(
      quality.distractor_quality.findings?.map(
        ({ questionIndex }) => questionIndex,
      ),
    ).toEqual([2, 3]);
    expect(
      quality.visual_clues.findings?.map(({ questionIndex }) => questionIndex),
    ).toEqual([2]);
    expect(quality.instruction_adherence.choice).toBe('unclear');
  });

  it('keeps Tzivia key agreement separate from a verified ambiguity the critic missed', () => {
    const { quality } = verifyDiagramQuizRubric(
      {
        items: [
          {
            questionId: 'memory-1',
            grounding: { support: 'explicit', sourceExcerpt: memorySource },
            checks: {
              source_grounding: { verdict: 'pass' },
              unique_answer: {
                verdict: 'fail',
                explanation:
                  'B and C express the same association, and the stem leaves arrow direction unspecified.',
                optionExcerpts: [
                  { option: 'B', excerpt: 'Similar chunks --> Vector' },
                  { option: 'C', excerpt: 'Vector --> Similar chunks' },
                ],
                sourceExcerpt: memorySource,
              },
            },
          },
        ],
      },
      [association],
      '',
    );
    expect(quality.unique_answer.choice).toBe('fail');
    const critic = {
      id: 'critic',
      outputs: {
        [ARTIFACT_PIPELINE_STATE_KEYS.criticResult]: {
          overallVerdict: 'pass',
          items: [{ itemIndex: 4, severity: 'ok' }],
        },
      },
    };
    expect(evaluateCriticMisses(critic, quality)).toMatchObject({
      choice: 'fail',
      findings: [{ questionIndex: 4 }],
    });
  });

  it('makes wrong IDs, uncited instructions, and cross-question excerpts inconclusive', () => {
    const { quality, sourceAssessments } = verifyDiagramQuizRubric(
      {
        items: [
          { questionId: 'wrong-id', ...passChecks(tcpSource[0]) },
          {
            questionId: 'tcp-3',
            grounding: {
              support: 'inferred',
              sourceExcerpt: tcpSource[1],
              explanation:
                'A receiver advertisement establishes the direction.',
            },
            checks: {
              source_grounding: { verdict: 'pass' },
              visual_clues: {
                verdict: 'fail',
                explanation: 'Visual issue.',
                optionExcerpts: [
                  { option: 'A', excerpt: 'SYN-SENT' },
                  { option: 'B', excerpt: 'FIN' },
                ],
              },
              instruction_adherence: {
                verdict: 'fail',
                explanation: 'The instruction was broken.',
                optionExcerpts: [{ option: 'B', excerpt: 'FIN' }],
                instructionExcerpt: 'Use a colorful palette.',
              },
            },
          },
        ],
      },
      [handshake, probe],
      'Use identical icon treatment across choices.',
    );
    expect(quality.visual_clues).toMatchObject({
      choice: 'unclear',
      evidence: [],
    });
    expect(quality.instruction_adherence.choice).toBe('unclear');
    expect(quality.source_grounding.choice).toBe('unclear');
    expect(sourceAssessments.map(({ support }) => support)).toEqual([
      'unclear',
      'inferred',
    ]);
  });

  it('preserves inspected option evidence from a deterministic gate when the model passes the rubric', () => {
    const gates = diagramQuizGateRubricAnswers(
      [
        {
          question: 'Match the strategies to their retrieval units.',
          diagrams: ['A --> C', 'D --> B', 'B --> D', 'E --> A'],
          correctAnswer: 2,
        },
      ],
      [
        {
          gateId: 'duplicateOptions',
          severity: 'blocker',
          message: 'The options show the same pairings.',
          repairTarget: {
            questionIndex: 0,
            diagramIndex: 1,
            comparedDiagramIndex: 2,
          },
        },
      ],
    );
    expect(
      mergeQuizRubricAnswers([
        gates.unique_answer,
        { choice: 'pass', confidence: null, evidence: [] },
      ]),
    ).toMatchObject({
      choice: 'fail',
      findings: [
        {
          optionExcerpts: [
            { option: 'B', excerpt: 'D --> B' },
            { option: 'C', excerpt: 'B --> D' },
          ],
        },
      ],
    });
  });

  it('reports cut labels as a visual problem, not as a second answer', () => {
    const answers = diagramQuizGateRubricAnswers(
      [
        {
          question: 'What follows a timeout?',
          diagrams: ['A --> B', 'C --> D', 'E --> F', 'G --> H'],
          correctAnswer: 0,
        },
      ],
      [
        {
          gateId: 'cutLabels',
          severity: 'blocker',
          message: 'Labels are cut on screen.',
          repairTarget: {
            questionIndex: 0,
            diagramIndex: 1,
            comparedDiagramIndex: 0,
          },
        },
      ],
    );
    expect(answers).toEqual({
      visual_clues: expect.objectContaining({
        choice: 'fail',
        findings: [
          expect.objectContaining({ explanation: 'Labels are cut on screen.' }),
        ],
      }),
    });
  });

  it('requests all seven decisions and the exact stable item ID', async () => {
    const reserve = vi.fn();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        model: 'test-reviewer',
        usage: { prompt_tokens: 900, completion_tokens: 120, cost: 0.0004 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                items: [
                  {
                    questionId: 'tcp-1',
                    grounding: {
                      support: 'explicit',
                      sourceExcerpt: tcpSource[0],
                      explanation: null,
                    },
                    checks: {
                      distractor_quality: 'pass',
                      source_grounding: 'pass',
                      unique_answer: 'pass',
                      visual_clues: 'pass',
                      instruction_adherence: 'unclear',
                      hint_quality: 'pass',
                      pedagogical_quality: 'pass',
                    },
                  },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await requestDiagramQuizRubric(
        'test-key',
        'openai/gpt-oss-120b',
        [handshake],
        '',
        reserve,
      );
      const request = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
      expect(request.response_format.type).toBe('json_object');
      expect(request.model).toBe('openai/gpt-oss-120b');
      expect(result).toMatchObject({
        model: 'test-reviewer',
        inputTokens: 900,
        outputTokens: 120,
        costUsd: 0.0004,
      });
      const state = JSON.parse(request.messages[1].content);
      expect(state.items[0].questionId).toBe('tcp-1');
      expect(state.items[0]).not.toHaveProperty('normalizedSource');
      expect(Object.keys(state.criteria)).toHaveLength(7);
      expect(result.sourceAssessments[0]).toMatchObject({
        questionIndex: 0,
        support: 'explicit',
      });
      expect(result.quality.source_grounding.choice).toBe('pass');
      // Missing instructions are the only open check, and asking again cannot add them.
      expect(result.quality.instruction_adherence.choice).toBe('unclear');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(reserve).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps verified items and marks missing decisions inconclusive when provider output is cut off', async () => {
    const first = { questionId: 'tcp-1', ...passChecks(tcpSource[0]) };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          choices: [
            {
              finish_reason: 'length',
              message: {
                content: `{"items":[${JSON.stringify(first)},{"questionId":"tcp-3","checks":`,
              },
            },
          ],
        }),
      ),
    );
    try {
      const result = await requestDiagramQuizRubric(
        'key',
        'provider/selected-model:free',
        [handshake, probe],
        '',
        vi.fn().mockRejectedValue(new Error('Daily limit reached')),
      );
      expect(result.incomplete).toBe(true);
      expect(result.model).toBe('provider/selected-model:free');
      expect(result.sourceAssessments.map(({ support }) => support)).toEqual([
        'explicit',
        'unclear',
      ]);
      expect(result.quality.source_grounding.choice).toBe('unclear');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('records why each question is inconclusive', () => {
    const { quality, questionChecks } = verifyDiagramQuizRubric(
      {
        items: [
          {
            questionId: 'tcp-3',
            grounding: { support: 'unclear' },
            checks: {
              unique_answer: 'unclear',
              visual_clues: {
                verdict: 'fail',
                explanation: 'Only one option is cited.',
                optionExcerpts: [{ option: 'A', excerpt: 'window probe 🔍' }],
              },
              distractor_quality: {
                verdict: 'fail',
                explanation: 'The cited label is not in the option.',
                optionExcerpts: [{ option: 'B', excerpt: 'S -->|RST| R' }],
                sourceExcerpt: tcpSource[1],
              },
            },
          },
          {
            questionId: 'tcp-4',
            grounding: { support: 'unsupported', sourceExcerpt: tcpSource[2] },
            checks: {
              source_grounding: 'pass',
              unique_answer: 'pass',
              visual_clues: 'pass',
              distractor_quality: 'pass',
            },
          },
        ],
      },
      [handshake, probe, teardown],
      '',
    );
    expect(quality.source_grounding.unclearReasons).toEqual([
      { questionIndex: 0, reason: 'no_answer' },
      { questionIndex: 2, reason: 'reviewer_unsure' },
      { questionIndex: 3, reason: 'contradiction' },
    ]);
    expect(quality.unique_answer.unclearReasons).toEqual([
      { questionIndex: 0, reason: 'no_answer' },
      { questionIndex: 2, reason: 'reviewer_unsure' },
    ]);
    expect(quality.visual_clues.unclearReasons).toContainEqual({
      questionIndex: 2,
      reason: 'evidence_missing',
    });
    expect(quality.distractor_quality.unclearReasons).toContainEqual({
      questionIndex: 2,
      reason: 'quote_not_found',
      quote: 'S -->|RST| R',
    });
    expect(
      quality.instruction_adherence.unclearReasons?.map(({ reason }) => reason),
    ).toEqual(['context_missing', 'context_missing', 'context_missing']);
    expect(questionChecks[2]).toEqual({
      questionIndex: 3,
      checks: {
        source_grounding: 'unclear',
        unique_answer: 'pass',
        visual_clues: 'pass',
        distractor_quality: 'pass',
        instruction_adherence: 'unclear',
        hint_quality: 'pass',
        pedagogical_quality: 'unclear',
      },
    });
  });

  it('ignores stray backslashes in a quote from an option', () => {
    const item = buildDiagramQuizRubricItem(
      'gap',
      0,
      {
        question: 'Which diagram records a gap?',
        diagrams: [
          'Check -- No --> Gap["Record the gap"]\nGap --> Report',
          'Check -- No --> Drop["Drop the claim"]',
          'Check --> Report',
          'Report --> Check',
        ],
        correctAnswer: 0,
      },
      memorySource,
    );
    const review = (excerpt: string) =>
      verifyDiagramQuizRubric(
        {
          items: [
            {
              questionId: 'gap',
              checks: {
                distractor_quality: {
                  verdict: 'fail',
                  explanation: 'The option is a throwaway.',
                  optionExcerpts: [{ option: 'A', excerpt }],
                  sourceExcerpt: memorySource,
                },
              },
            },
          ],
        },
        [item],
        '',
      ).quality.distractor_quality.choice;
    expect(review('Gap[\\"Record the gap\\"]')).toBe('fail');
    expect(review('Gap[\\"Record the gap\\"]\\nGap --> Report')).toBe('fail');
    expect(review('Gap[\\"Record a gap\\"]')).toBe('unclear');
  });

  describe('evidence for a failure', () => {
    const INSTRUCTION = 'Use identical icon treatment across choices.';
    const complete = {
      verdict: 'fail',
      explanation: 'The option belongs to another phase.',
      optionExcerpts: [{ option: 'B', excerpt: 'S -->|FIN| R' }],
      sourceExcerpt: tcpSource[1],
      instructionExcerpt: INSTRUCTION,
    };
    const assess = (criterion: string, changes = {}) =>
      verifyDiagramQuizRubric(
        {
          items: [
            {
              questionId: 'tcp-3',
              checks: { [criterion]: { ...complete, ...changes } },
            },
          ],
        },
        [probe],
        INSTRUCTION,
      ).quality[criterion];

    it('can leave the fields it does not use empty', () => {
      const { choice, findings } = assess('distractor_quality', {
        instructionExcerpt: '',
        questionExcerpt: ' ',
      });
      expect(choice).toBe('fail');
      expect(findings).toEqual([
        {
          questionIndex: 2,
          explanation: complete.explanation,
          optionExcerpts: complete.optionExcerpts,
          sourceExcerpt: tcpSource[1],
        },
      ]);
    });

    it('can quote several lines of one option', () => {
      const lines = {
        optionExcerpts: [
          { option: 'B', excerpt: 'S -->|FIN|' },
          { option: 'B', excerpt: '|FIN| R' },
        ],
      };
      const { choice, findings } = assess('distractor_quality', lines);
      expect(choice).toBe('fail');
      expect(findings?.[0].optionExcerpts).toEqual([
        { option: 'B', excerpt: 'S -->|FIN|\n|FIN| R' },
      ]);
      // These need two different options.
      for (const criterion of ['unique_answer', 'visual_clues'])
        expect(assess(criterion, lines).unclearReasons).toEqual([
          { questionIndex: 2, reason: 'evidence_missing' },
        ]);
    });

    it.each([
      ['distractor_quality', 'instructionExcerpt'],
      ['distractor_quality', 'questionExcerpt'],
      ['instruction_adherence', 'sourceExcerpt'],
    ])('lets %s fail despite a wrong %s', (criterion, field) => {
      const { choice, findings } = assess(criterion, {
        [field]: 'A sentence from the criteria.',
      });
      expect(choice).toBe('fail');
      expect(findings?.[0]).not.toHaveProperty(field);
    });

    it.each([
      ['distractor_quality', 'sourceExcerpt'],
      ['source_grounding', 'sourceExcerpt'],
      ['unique_answer', 'sourceExcerpt'],
      ['instruction_adherence', 'instructionExcerpt'],
      ['hint_quality', 'questionExcerpt'],
      ['pedagogical_quality', 'questionExcerpt'],
    ])('leaves %s open without the right %s', (criterion, field) => {
      const quote = 'A sentence from the criteria.';
      const item = { ...probe, hint: 'Think of the receiver.' };
      const outcome = (changes: object) =>
        verifyDiagramQuizRubric(
          {
            items: [
              {
                questionId: 'tcp-3',
                grounding: {
                  support: 'unsupported',
                  sourceExcerpt: tcpSource[1],
                },
                checks: { [criterion]: { ...complete, ...changes } },
              },
            ],
          },
          [item],
          INSTRUCTION,
        ).quality[criterion].unclearReasons;
      expect(outcome({ [field]: quote })).toEqual([
        { questionIndex: 2, reason: 'quote_not_found', quote },
      ]);
      expect(outcome({ [field]: '' })).toEqual([
        { questionIndex: 2, reason: 'evidence_missing' },
      ]);
    });
  });

  it('keeps the outcome of every question when there are too many findings', () => {
    const items = Array.from({ length: 14 }, (_, index) => ({
      ...probe,
      questionId: `item-${index}`,
      questionIndex: index,
    }));
    const { quality, questionChecks } = verifyDiagramQuizRubric(
      {
        items: items.map(({ questionId, questionIndex }) => ({
          questionId,
          grounding: { support: 'explicit', sourceExcerpt: tcpSource[1] },
          checks: {
            visual_clues:
              questionIndex === 0
                ? 'pass'
                : {
                    verdict: 'fail',
                    explanation: 'Only one option has an icon.',
                    optionExcerpts: [
                      { option: 'A', excerpt: 'window probe 🔍' },
                      { option: 'B', excerpt: '|FIN|' },
                    ],
                  },
          },
        })),
      },
      items,
      '',
    );
    expect(quality.visual_clues.findings).toHaveLength(12);
    expect(questionChecks.map(({ checks }) => checks.visual_clues)).toEqual([
      'pass',
      ...Array(13).fill('fail'),
    ]);
  });

  it('does not trust duplicated question IDs', () => {
    const row = { questionId: 'tcp-1', ...passChecks(tcpSource[0]) };
    expect(
      verifyDiagramQuizRubric({ items: [row, row] }, [handshake], '').quality
        .source_grounding.choice,
    ).toBe('unclear');
  });
});

describe('lesson quotes', () => {
  const filler = (count: number) => 'Lorem ipsum. '.repeat(count).trim();
  const sequence =
    'C->>A: Read supplier audit A-->>C: Claims with source and date C->>L: Read logistics L-->>C: Claims with source and date C->>Q: Read quality Q-->>C: Claims or no relevant metric C->>N: Read news N-->>C: Claims or no relevant metric C->>M: Add all successful claims';
  const lesson = [
    filler(53),
    sequence,
    'The count was Well-Established with 11.0 shipments (as of 2026-04-05) . After the timeout, it becomes Incomplete because logistics was its exclusive source.',
    'The supplier contract defines “on time” as `within two days` of the promised date.',
    'The logistics audit from June does not treat the supplier estimate as evidence of delivery.',
    'The writer saves claims to the ledger rather than the final report. The supervisor accepts the report unless a claim has no source.',
    'The first reader checked 40 claims and the second checked 12 claims from the news. The last reader checked 9 claims from the audit.',
    filler(180),
    'The appendix lists every reader.',
  ].join(' ');
  const item = buildDiagramQuizRubricItem(
    'readers',
    3,
    {
      question: 'Which diagram shows the reader sequence?',
      diagrams: [sequence, 'Audit', 'Logistics', 'News'],
      correctAnswer: 0,
    },
    lesson,
  );
  const review = (sourceExcerpt: string) =>
    verifyDiagramQuizRubric(
      { items: [{ questionId: 'readers', ...passChecks(sourceExcerpt) }] },
      [item],
      '',
    );

  it.each<[string, string, string?]>([
    [
      'drops the space HTML conversion leaves before punctuation',
      'with 11.0 shipments (as of 2026-04-05). After the timeout, it becomes Incomplete',
    ],
    ['runs across two passages', sequence],
    [
      'leaves out whole Mermaid messages',
      'A-->>C: Claims with source and date ... C->>M: Add all successful claims',
      sequence.slice(sequence.indexOf('A-->>C')),
    ],
    [
      'leaves out a whole sentence',
      'because logistics was its exclusive source. [...] The logistics audit from June does not treat the supplier estimate',
      "because logistics was its exclusive source. The supplier contract defines 'on time' as within two days of the promised date. The logistics audit from June does not treat the supplier estimate",
    ],
    [
      'marks a sentence that goes on',
      '... it becomes Incomplete because logistics was its exclusive ...',
    ],
    [
      'uses other quote marks and no backticks',
      'The supplier contract defines "on time" as within two days of the promised date.',
    ],
    [
      'has stray backslashes',
      'The supplier contract defines \\"on time\\" as within two days of the promised date.',
    ],
    [
      'leaves out the end of a sentence',
      'defines "on time" as within two days... The logistics audit from June does not treat the supplier estimate as evidence',
      "defines 'on time' as within two days of the promised date. The logistics audit from June does not treat the supplier estimate as evidence",
    ],
    [
      'leaves out "rather than" at the end of a sentence',
      'The writer saves claims to the ledger ... The supervisor accepts the report',
      'The writer saves claims to the ledger rather than the final report. The supervisor accepts the report',
    ],
    [
      'leaves out words inside a sentence',
      'The logistics audit ... does not treat the supplier estimate as evidence of delivery.',
      'The logistics audit from June does not treat the supplier estimate as evidence of delivery.',
    ],
    [
      'joins distant parts of the lesson',
      'The logistics audit from June does not treat the supplier estimate as evidence of delivery. ... The appendix lists every reader.',
    ],
  ])('accepts a quote that %s', (_case, quote, original = quote) => {
    expect(item.sourcePassages.some((passage) => passage.includes(quote))).toBe(
      false,
    );
    const { quality, sourceAssessments } = review(quote);
    expect(sourceAssessments[0]).toMatchObject({
      support: 'explicit',
      sourceExcerpt: original,
    });
    expect(quality.source_grounding).toEqual({
      choice: 'pass',
      confidence: null,
      evidence: [],
    });
  });

  it.each([
    ['changes a number', 'with 12.0 shipments (as of 2026-04-05).'],
    ['contains no words', '... ... ... ...'],
    [
      'changes a word',
      'it becomes Contested because logistics was its exclusive source.',
    ],
    [
      'reverses its parts',
      'C->>M: Add all successful claims ... C->>A: Read supplier audit',
    ],
    [
      'leaves out a "not"',
      'The logistics audit from June does ... treat the supplier estimate as evidence of delivery.',
    ],
    [
      'leaves out "unless" at the end of a sentence',
      'The supervisor accepts the report ... The appendix lists every reader.',
    ],
    [
      'leaves out "rather than" inside a sentence',
      'The writer saves claims to ... the final report.',
    ],
    [
      'joins two claims from one sentence',
      'The first reader checked ... 12 claims from the news.',
    ],
    [
      'joins claims from two sentences',
      'The first reader checked ... 9 claims from the audit.',
    ],
    [
      'has a part that is not in the lesson',
      'After the timeout, it becomes Incomplete ... The writer deletes the ledger.',
    ],
  ])('rejects a quote that %s and records it', (_case, quote) => {
    const { quality, sourceAssessments } = review(quote);
    expect(sourceAssessments[0]).toEqual({
      questionIndex: 3,
      support: 'unclear',
    });
    expect(quality.source_grounding).toMatchObject({
      choice: 'unclear',
      unclearReasons: [{ questionIndex: 3, reason: 'quote_not_found', quote }],
    });
  });
});

describe('second look at unsettled checks', () => {
  const PASSED = {
    distractor_quality: 'pass',
    source_grounding: 'pass',
    unique_answer: 'pass',
    visual_clues: 'pass',
    instruction_adherence: 'pass',
    hint_quality: 'pass',
    pedagogical_quality: 'pass',
  };
  const INSTRUCTIONS = 'Use identical icon treatment across choices.';
  const weakOption = (excerpt: string) => ({
    verdict: 'fail',
    explanation: 'The option belongs to another phase.',
    optionExcerpts: [{ option: 'B', excerpt }],
    sourceExcerpt: tcpSource[1],
  });
  const review = (questionId: string, quote: string, checks = {}) => ({
    questionId,
    grounding: { support: 'explicit', sourceExcerpt: quote },
    checks: { ...PASSED, ...checks },
  });
  const reply = (items: unknown[], finish_reason = 'stop') =>
    Response.json({
      model: 'test-reviewer',
      usage: { prompt_tokens: 900, completion_tokens: 100, cost: 0.001 },
      choices: [
        { finish_reason, message: { content: JSON.stringify({ items }) } },
      ],
    });
  /** The first question is settled. The second has two quotes that match nothing. */
  const first = [
    review('tcp-1', tcpSource[0]),
    review('tcp-3', 'The sender never probes the receiver.', {
      distractor_quality: weakOption('S -->|RST| R'),
    }),
  ];
  const reserve = vi.fn<() => Promise<void>>();
  const request = (...replies: Response[]) => {
    const fetchMock = vi.fn<typeof fetch>();
    for (const next of replies) fetchMock.mockResolvedValueOnce(next);
    vi.stubGlobal('fetch', fetchMock);
    reserve.mockReset().mockResolvedValue();
    return {
      fetchMock,
      run: () =>
        requestDiagramQuizRubric(
          'key',
          'provider/model:free',
          [handshake, probe],
          INSTRUCTIONS,
          reserve,
        ),
    };
  };
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks once more about the open checks only and uses the new answers', async () => {
    const { fetchMock, run } = request(
      reply(first),
      reply([
        review('tcp-3', tcpSource[1], {
          distractor_quality: weakOption('S -->|FIN| R'),
          // Settled the first time, so this answer does not count.
          pedagogical_quality: {
            verdict: 'fail',
            explanation: 'The stem is vague.',
            questionExcerpt: 'flow control at a zero window',
          },
        }),
      ]),
    );
    const result = await run();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(reserve).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
    const state = JSON.parse(body.messages[1].content);
    const open = ['distractor_quality', 'source_grounding'];
    expect(Object.keys(state.criteria)).toEqual(open);
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      questionId: 'tcp-3',
      sourcePassages: probe.sourcePassages,
      unsettled: {
        distractor_quality: {
          rejectedQuote: 'S -->|RST| R',
          firstAnswer: weakOption('S -->|RST| R'),
        },
        source_grounding: {
          rejectedQuote: 'The sender never probes the receiver.',
          firstAnswer: { grounding: first[1].grounding, verdict: 'pass' },
        },
      },
    });
    expect(Object.keys(state.items[0].unsettled)).toEqual(open);

    expect(result.questionChecks).toEqual([
      { questionIndex: 0, checks: PASSED },
      { questionIndex: 2, checks: { ...PASSED, distractor_quality: 'fail' } },
    ]);
    expect(result.quality.distractor_quality).toMatchObject({
      choice: 'fail',
      findings: [
        {
          questionIndex: 2,
          optionExcerpts: [{ option: 'B', excerpt: 'S -->|FIN| R' }],
        },
      ],
    });
    expect(result.quality.distractor_quality.unclearReasons).toBeUndefined();
    expect(result.sourceAssessments).toEqual([
      { questionIndex: 0, support: 'explicit', sourceExcerpt: tcpSource[0] },
      { questionIndex: 2, support: 'explicit', sourceExcerpt: tcpSource[1] },
    ]);
    expect(result).toMatchObject({ inputTokens: 1800, outputTokens: 200 });
    expect(result.costUsd).toBeCloseTo(0.002, 10);
  });

  it.each<[string, () => ReturnType<typeof request>, number]>([
    [
      'the daily limit is reached',
      () => {
        const mocks = request(reply(first));
        reserve.mockRejectedValue(new Error('Daily limit reached'));
        return mocks;
      },
      1,
    ],
    [
      'the second request fails',
      () => request(reply(first), new Response(null, { status: 429 })),
      2,
    ],
    [
      'the second reply is not usable',
      () => request(reply(first), Response.json({ choices: [] })),
      2,
    ],
    [
      'the second reply settles nothing',
      () =>
        request(
          reply(first),
          reply([
            review('tcp-3', 'Another invented quote.', {
              distractor_quality: 'unclear',
            }),
          ]),
        ),
      2,
    ],
  ])('keeps the first answers when %s', async (_case, prepare, requests) => {
    const { fetchMock, run } = prepare();
    const { quality, questionChecks, sourceAssessments } = await run();
    expect(fetchMock).toHaveBeenCalledTimes(requests);
    expect(quality.distractor_quality).toMatchObject({
      choice: 'unclear',
      unclearReasons: [
        { questionIndex: 2, reason: 'quote_not_found', quote: 'S -->|RST| R' },
      ],
    });
    expect(questionChecks[1].checks).toEqual({
      ...PASSED,
      distractor_quality: 'unclear',
      source_grounding: 'unclear',
    });
    expect(sourceAssessments[1]).toEqual({
      questionIndex: 2,
      support: 'unclear',
    });
  });

  it('does not log a reply that cannot be read', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const content = 'Quoted lesson text';
    await request(
      reply(first),
      Response.json({ choices: [{ message: { content } }] }),
    ).run();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.lastCall)).toContain('Invalid reply');
    expect(JSON.stringify(warn.mock.lastCall)).not.toContain('Quoted');
    warn.mockRestore();
  });

  it('completes a reply that was cut off', async () => {
    const { fetchMock, run } = request(
      reply(first.slice(0, 1), 'length'),
      reply([review('tcp-3', tcpSource[1])]),
    );
    const result = await run();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.incomplete).toBeUndefined();
    expect(result.questionChecks.map(({ checks }) => checks)).toEqual([
      PASSED,
      PASSED,
    ]);
  });
});

describe('experiments with other wording', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the order of the prompt and reports the cost of an unusable reply', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        choices: [{ message: { content: 'Sorry, no JSON.' } }],
        usage: { cost: 0.03 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const onCost = vi.fn();
    // Firestore returns the checks in alphabetical order.
    const wording = {
      distractor_quality: 'My wording.',
      hint_quality: DIAGRAM_QUIZ_RUBRIC_CRITERIA.hint_quality,
      instruction_adherence: DIAGRAM_QUIZ_RUBRIC_CRITERIA.instruction_adherence,
      pedagogical_quality: DIAGRAM_QUIZ_RUBRIC_CRITERIA.pedagogical_quality,
      source_grounding: DIAGRAM_QUIZ_RUBRIC_CRITERIA.source_grounding,
      unique_answer: DIAGRAM_QUIZ_RUBRIC_CRITERIA.unique_answer,
      visual_clues: DIAGRAM_QUIZ_RUBRIC_CRITERIA.visual_clues,
    };
    await expect(
      requestDiagramQuizRubric(
        'key',
        'openai/gpt-oss-120b',
        [handshake],
        '',
        async () => undefined,
        { wording, onCost },
      ),
    ).rejects.toThrow();
    expect(onCost).toHaveBeenCalledExactlyOnceWith(0.03);
    const request = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
    const { criteria } = JSON.parse(request.messages[1].content);
    expect(Object.keys(criteria)).toEqual(
      Object.keys(DIAGRAM_QUIZ_RUBRIC_CRITERIA),
    );
    expect(criteria.distractor_quality).toBe('My wording.');
  });
});

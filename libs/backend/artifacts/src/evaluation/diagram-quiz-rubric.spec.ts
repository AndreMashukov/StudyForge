import { describe, expect, it, vi } from 'vitest';
import {
  buildDiagramQuizRubricItem,
  diagramQuizGateRubricAnswers,
  mergeQuizRubricAnswers,
  requestDiagramQuizRubric,
  verifyDiagramQuizRubric,
} from './diagram-quiz-rubric';
import { evaluateCriticMisses } from './evaluate-diagram-quiz';
import { ARTIFACT_PIPELINE_STATE_KEYS } from '../artifact-pipeline-state-keys';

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

  it('requests all seven decisions and the exact stable item ID', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        model: 'test-reviewer',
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
      );
      const request = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
      expect(request.response_format.type).toBe('json_object');
      expect(request.model).toBe('openai/gpt-oss-120b');
      expect(result.model).toBe('test-reviewer');
      const state = JSON.parse(request.messages[1].content);
      expect(state.items[0].questionId).toBe('tcp-1');
      expect(Object.keys(state.criteria)).toHaveLength(7);
      expect(result.sourceAssessments[0]).toMatchObject({
        questionIndex: 0,
        support: 'explicit',
      });
      expect(result.quality.source_grounding.choice).toBe('pass');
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

  it('does not trust duplicated question IDs', () => {
    const row = { questionId: 'tcp-1', ...passChecks(tcpSource[0]) };
    expect(
      verifyDiagramQuizRubric({ items: [row, row] }, [handshake], '').quality
        .source_grounding.choice,
    ).toBe('unclear');
  });
});

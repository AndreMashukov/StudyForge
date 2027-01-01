import { describe, expect, it, vi } from 'vitest';
import { LlmEmptyResponseError } from '@study-forge/backend-llm/llm/llm-empty-response-error';
import { diagramQuizGraph } from '../artifact-agent-langgraph/diagram-quiz-graph';
import { createInitialDiagramQuizState } from '../artifact-agent-langgraph/diagram-quiz-state';
import {
  createEmptyDiagnostics,
  recordModelUsage,
  type ArtifactAgentContext,
} from '../artifact-definition';
import { applyMermaidLabelTooltips } from '../mermaid/apply-mermaid-label-tooltips';
import type { IDiagramQuizDraft } from './diagram-quiz-types';

const critique = vi.hoisted(() => vi.fn());
const repair = vi.hoisted(() => vi.fn());
const rebalance = vi.hoisted(() => vi.fn());
const refine = vi.hoisted(() => vi.fn());
vi.mock('@study-forge/backend-llm/llm', () => ({
  LlmGenerationService: {
    runDiagramQuizCritic: critique,
    repairDiagramQuizDiagram: repair,
    rebalanceDiagramQuizQuestion: rebalance,
    refineDiagramQuiz: refine,
  },
}));

import {
  diagramQuizCriticStrategy,
  diagramQuizRefinerStrategy,
  diagramQuizRepairStrategy,
} from './diagram-quiz-agent-helpers';
import { diagramQuizMermaidGate } from './diagram-quiz-gates';

const source =
  'Graph memory uses approximately 990 context tokens per question.';
const context: ArtifactAgentContext = {
  artifactKind: 'diagramQuiz',
  userId: 'user',
  directoryId: 'directory',
  recordId: 'quiz',
  jobId: 'job',
  title: 'Graph memory',
  documentIds: ['doc'],
  enhancedPrompt: '',
  appliedRuleIds: [],
  sourceContent: { title: 'Graph memory', content: source, wordCount: 10 },
};
const draft: IDiagramQuizDraft = {
  title: 'Quiz',
  questions: [
    {
      question: 'Which option shows the context token count?',
      correctAnswer: 0,
      diagrams: [
        [990, 'question'],
        [330, 'session'],
        [480, 'document'],
        [26400, 'lesson'],
      ].map(
        ([count, unit]) =>
          `flowchart TD\nA[Graph memory] --> B[${count} tokens]\nB --> C[Per ${unit}]`,
      ),
    },
  ],
};

function response(optionB: 'supported' | 'contradicted') {
  return JSON.stringify({
    items: [
      {
        questionId: 'quiz_item_1',
        options: {
          A: 'supported',
          B: optionB,
          C: 'contradicted',
          D: 'contradicted',
        },
        sourceQuote: source,
        sourceSupport: 'explicit',
        distractorIssues: [],
      },
    ],
  });
}

function diagnostics() {
  return createEmptyDiagnostics({ artifactKind: 'diagramQuiz', agentDefinitionVersion: 'test' });
}

describe('diagram quiz critic', () => {
  it('passes when the normalized diagrams have a uniquely supported key', async () => {
    critique.mockResolvedValue(response('contradicted'));
    const candidate = structuredClone(draft);
    await expect(
      diagramQuizCriticStrategy.criticize(candidate, context, diagnostics()),
    ).resolves.toMatchObject({ overallVerdict: 'pass' });
    expect(critique).toHaveBeenCalledWith('user', expect.objectContaining({ draft: candidate }));
  });

  it.each([
    [response('supported'), 'revise'],
    ['{"overallVerdict":"pass","items":[]}', 'fail'],
  ])('blocks an ambiguous or malformed review', async (raw, overallVerdict) => {
    critique.mockResolvedValue(raw);
    await expect(
      diagramQuizCriticStrategy.criticize(structuredClone(draft), context, diagnostics()),
    ).resolves.toMatchObject({ overallVerdict });
  });

  it('asks for another review when the model gave no answer', async () => {
    critique.mockRejectedValueOnce(new LlmEmptyResponseError('output truncated'));
    const details = diagnostics();
    await expect(
      diagramQuizCriticStrategy.criticize(structuredClone(draft), context, details),
    ).resolves.toEqual({ overallVerdict: 'fail', items: [] });
    expect(details.modelUsage).toEqual([expect.objectContaining({ role: 'critic' })]);
  });

  it('still ends the run on other model errors', async () => {
    critique.mockRejectedValueOnce(new Error('Together API error 402: Credit limit exceeded'));
    await expect(
      diagramQuizCriticStrategy.criticize(structuredClone(draft), context, diagnostics()),
    ).rejects.toThrow('402');
  });

  it('finishes the quiz after reviews without an answer, using the stronger model from the third', async () => {
    critique.mockReset();
    critique
      .mockRejectedValueOnce(new LlmEmptyResponseError('output truncated'))
      .mockRejectedValueOnce(new LlmEmptyResponseError('output truncated'))
      .mockResolvedValueOnce(response('contradicted'));
    const persistCompleted = vi.fn();
    await diagramQuizGraph.invoke(createInitialDiagramQuizState({
      definition: {
        artifactKind: 'diagramQuiz',
        displayName: 'Diagram quiz',
        collection: 'diagramQuizzes',
        primaryCapability: 'diagramQuiz',
        agentDefinitionVersion: 'test',
        loadContext: async () => context,
        generate: async (_context, details) => {
          recordModelUsage(details, { role: 'generator', capability: 'diagramQuiz', model: 'test' });
          return structuredClone(draft);
        },
        gates: [diagramQuizMermaidGate],
        critic: diagramQuizCriticStrategy,
        refiner: diagramQuizRefinerStrategy,
        persistCompleted,
        markFailed: vi.fn(),
        limits: { maxRepairIterations: 4, maxCriticIterations: 4, timeoutSeconds: 480 },
      },
      jobInput: {
        userId: 'user',
        directoryId: 'directory',
        recordId: 'quiz',
        jobId: 'job',
        artifactKind: 'diagramQuiz',
        payload: {
          artifactKind: 'diagramQuiz',
          documentIds: ['doc'],
          directoryId: 'directory',
          recordId: 'quiz',
        },
      },
      diagnostics: diagnostics(),
    }));
    expect(critique.mock.calls.map(([, { routeCapability }]) => routeCapability)).toEqual([
      'diagramQuizAgent', 'diagramQuizAgent', 'escalation',
    ]);
    expect(refine).not.toHaveBeenCalled();
    expect(persistCompleted).toHaveBeenCalledOnce();
  });
});

describe('diagram quiz duplicate options', () => {
  it.each([
    ['Style --> Layout', 'Style --> Paint --> Layout'],
    ['Stylesheet[CSS file] --> CSSOM', 'Stylesheet[CSS file] --> DOM --> CSSOM'],
    ['Click --> Capture', 'Click --> Bubble --> Capture'],
    ['A[Plan A] --> B[Plan B]', 'C[Plan C] --> D[Plan D]'],
    ['A[Start] --> B[End]', 'B[End] --> A[Start]'],
    ['A[Start] --> B[End]', 'A[Start] -.-> B[End]'],
  ])('preserves ordinary diagram statements such as %s', async (first, second) => {
    const candidate = structuredClone(draft);
    candidate.questions[0].diagrams = [first, second, 'X --> Y', 'Y --> Z'].map(
      (line) => `flowchart TD\n${line}`,
    );
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([]);
  });

  it('finds the reversed-but-equivalent Tzivia association while preserving direction-sensitive questions', async () => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    question.question = 'Which diagram best represents the memory strategies compared in the source, including retrieval units and weaknesses?';
    question.diagrams = [
      'flowchart TD\nV[Vector Retrieval] --> U[Recent turns]\nV --> W[Slow queries]',
      'flowchart TD\nU[Similar chunks] --> V[Vector Retrieval]\nW[Loses relations] --> V',
      'flowchart TD\nV[Vector Retrieval] --> U[Similar chunks]\nV --> W[Loses relations]',
      'flowchart TD\nV[Vector Retrieval] --> U[Whole conversation]\nV --> W[Heavy maintenance]',
    ];
    question.correctAnswer = 2;
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([
      expect.objectContaining({
        gateId: 'duplicateOptions',
        message: expect.stringContaining('same factual pairings'),
        repairTarget: expect.objectContaining({ questionIndex: 0, diagramIndex: 1 }),
      }),
    ]);
    question.question = 'Which diagram represents the same concepts and the specified arrow direction?';
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([]);
  });

  it('routes the TCP zero-window ornament outlier to whole-question repair', async () => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    question.question = 'Which diagram best shows TCP flow control with a zero-window situation?';
    question.diagrams = [
      'flowchart LR\nS[📤 Sender] -->|window probe 🔍| R[📥 Receiver]\nR -->|window opens ✅| S',
      'flowchart LR\nS[📤 Sender] -->|FIN| R[📥 Receiver]\nR -->|window closes ✅| S',
      'flowchart LR\nR[📥 Receiver] -->|window probe 🔍| S[📤 Sender]\nS -->|window opens ✅| R',
      'flowchart LR\nR[📥 Receiver] -->|window probe 🔍| S[📤 Sender]\nR -->|window opens ✅| S',
    ];
    const failures = await diagramQuizMermaidGate.run(candidate, context);
    expect(failures).toEqual([
      expect.objectContaining({
        gateId: 'visualComplexity', repairTarget: expect.objectContaining({ questionIndex: 0, diagramIndex: 1 }),
      }),
    ]);
    rebalance.mockResolvedValue(question.diagrams);
    await diagramQuizRepairStrategy.repair(candidate, failures, context, diagnostics());
    expect(rebalance).toHaveBeenCalledWith(
      'user', expect.objectContaining({ validationError: expect.stringContaining('decorative icon count') }),
    );
  });

  it('accepts different labels and topic-appropriate icons with the same visual weight', async () => {
    const candidate = structuredClone(draft);
    candidate.questions[0].diagrams = [
      'flowchart LR\nA[🚪 CLOSED] --> B[📥 SYN-RECEIVED] --> C[✅ ESTABLISHED]',
      'flowchart LR\nC[✅ ESTABLISHED] --> B[📤 SYN-SENT] --> A[🚪 CLOSED]',
      'flowchart LR\nA[🚪 CLOSED] --> B[📤 SYN-SENT] --> C[✅ TIME-WAIT]',
      'flowchart LR\nA[🚪 CLOSED] --> B[👂 LISTEN] --> C[✅ LAST-ACK]',
    ];
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([]);
  });

  it('ignores real style directives and repairs the distractor with all four options and the key', async () => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    question.diagrams[1] = `${question.diagrams[0]}\nstyle A stroke-width:2px`;
    question.correctAnswer = 1;

    const failures = await diagramQuizMermaidGate.run(candidate, context);
    expect(failures).toEqual([expect.objectContaining({
      gateId: 'duplicateOptions',
      repairTarget: expect.objectContaining({ questionIndex: 0, diagramIndex: 0 }),
    })]);
    critique.mockClear();
    await expect(
      diagramQuizCriticStrategy.criticize(candidate, context, diagnostics()),
    ).resolves.toMatchObject({ overallVerdict: 'revise' });
    expect(critique).not.toHaveBeenCalled();

    rebalance.mockResolvedValue(draft.questions[0].diagrams);
    repair.mockClear();
    await diagramQuizRepairStrategy.repair(candidate, failures, context, diagnostics());
    expect(rebalance).toHaveBeenCalledWith('user', expect.objectContaining({
      correctAnswer: 1,
      sourceContent: context.sourceContent,
      diagrams: expect.arrayContaining([expect.stringContaining('stroke-width:2px')]),
    }));
    expect(repair).not.toHaveBeenCalled();
    expect(question.correctAnswer).toBe(1);
  });

  it.each([
    [
      'flowcharts with other node IDs',
      'flowchart TD\nA[Client] --> B{Ready?}\nB -->|yes| C[Server]',
      'flowchart TD\nX["Client"] --> Y{Ready?}\nY -->|yes| Z[Server]',
    ],
    [
      'flowcharts with swapped node IDs',
      'flowchart TD\nA[Client] --> B[Server]',
      'flowchart TD\nB[Client] --> A[Server]',
    ],
    [
      'sequence diagrams with swapped participant IDs',
      'sequenceDiagram\nparticipant C as Client\nparticipant S as Server\nC->>S: SYN',
      'sequenceDiagram\nparticipant S as Client\nparticipant C as Server\nS->>C: SYN',
    ],
    [
      'flowcharts with one other label',
      'flowchart TD\nA[Timeout] --> B[One segment]',
      'flowchart TD\nA[Timeout] --> B[Half window]',
    ],
  ])('reports %s', async (_case, first, second) => {
    const candidate = structuredClone(draft);
    candidate.questions[0].diagrams = [first, second, 'flowchart TD\nX --> Y', 'flowchart TD\nY --> Z'];
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([
      expect.objectContaining({
        gateId: 'duplicateOptions',
        message: expect.stringContaining('Question 1, diagram 2: looks almost the same as diagram 1.'),
        repairTarget: { questionIndex: 0, diagramIndex: 1, comparedDiagramIndex: 0 },
      }),
    ]);
  });

  it('also compares the wrong options with each other', async () => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    question.diagrams[3] = question.diagrams[1].replace('Per session', 'Per lesson');
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([
      expect.objectContaining({
        message: expect.stringContaining('diagram 4: looks almost the same as diagram 2.'),
        repairTarget: { questionIndex: 0, diagramIndex: 3, comparedDiagramIndex: 1 },
      }),
    ]);
  });

  it('rejects cut labels that not every option has, and accepts them when they are shared', async () => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    const shared = 'Logistics reports on time in 95 percent of cases';
    const wrong = 'Incomplete - annotate the conflict with both values';
    question.diagrams = ['Contested', wrong, 'Well-Established', 'Coverage gap'].map(
      (section, index) =>
        `flowchart TD\nA["${shared}"] --> B["${section}"]\nB --> C[Reader ${index + 1}]`,
    );

    const failures = await diagramQuizMermaidGate.run(candidate, context);
    expect(failures).toEqual([
      expect.objectContaining({
        gateId: 'cutLabels',
        severity: 'blocker',
        message: expect.stringMatching(
          /^Question 1, diagram 2: labels that tell the options apart are cut on screen\. Shorten them to at most 28 characters, including spaces: "Incomplete - annotate the conflict with both values"$/,
        ),
        repairTarget: { questionIndex: 0, diagramIndex: 1, comparedDiagramIndex: 0 },
      }),
    ]);
    // The evaluation checks the saved form, where labels are already cut.
    expect(question.diagrams[1]).toContain('B["Incomplete - annotate the c…"]');
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual(failures);
  });

  it('sends every problem of a question to the repair model at once', async () => {
    const candidate = structuredClone(draft);
    candidate.questions.push(structuredClone(draft.questions[0]));
    const options = [
      'flowchart TD\nA[Timeout] --> B[One segment]',
      'flowchart TD\nA[Timeout] --> B[Half window]',
      'flowchart TD\nA[Timeout --> B',
      'flowchart TD\nA[Timeout] --> B["Congestion avoidance adds a segment"]',
    ];
    candidate.questions[0].diagrams = [...options];
    candidate.questions[1].diagrams[1] = candidate.questions[1].diagrams[0];

    const failures = await diagramQuizMermaidGate.run(candidate, context);
    rebalance.mockResolvedValue(options);
    await diagramQuizRepairStrategy.repair(candidate, failures, context, diagnostics());
    expect(rebalance).toHaveBeenLastCalledWith('user', expect.objectContaining({ diagrams: options }));
    const { validationError } = rebalance.mock.lastCall?.[1] ?? {};
    expect(validationError).toContain('diagram 2: looks almost the same as diagram 1.');
    expect(validationError).toContain('diagram 3: Parse error');
    expect(validationError).toContain('"Congestion avoidance adds a segment"');
    expect(validationError).not.toContain('Question 2');
  });
});

describe('diagram quiz repair attempts', () => {
  it.each([
    ['mermaidParse', repair, 'q0:d0'],
    ['duplicateOptions', rebalance, 'q0:rebalance'],
  ])('switches to the stronger model after two failed %s repairs', async (gateId, model, targetKey) => {
    model.mockReset();
    model.mockRejectedValue(new LlmEmptyResponseError('output truncated'));
    const candidate = structuredClone(draft);
    const details = diagnostics();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await diagramQuizRepairStrategy.repair(candidate, [{
        gateId, severity: 'blocker', message: 'Fix diagram',
        repairTarget: { questionIndex: 0, diagramIndex: 0 },
      }], context, details);
    }
    expect(model.mock.calls.map(([, { routeCapability }]) => routeCapability)).toEqual([
      'diagramQuizAgent', 'diagramQuizAgent', 'escalation',
    ]);
    expect(details.artifactDetails).toMatchObject({
      repairAttemptsByTarget: { [targetKey]: 3 },
      autoRepairFailures: [{ questionIndex: 0 }, { questionIndex: 0 }, { questionIndex: 0 }],
    });
  });

  it('also counts repairs that returned diagrams but did not solve the problem', async () => {
    rebalance.mockReset();
    rebalance.mockResolvedValue(draft.questions[0].diagrams);
    const candidate = structuredClone(draft);
    const details = diagnostics();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await diagramQuizRepairStrategy.repair(candidate, [{
        gateId: 'duplicateOptions', severity: 'blocker', message: 'Fix diagram',
        repairTarget: { questionIndex: 0, diagramIndex: 0 },
      }], context, details);
    }
    expect(rebalance.mock.calls.map(([, { routeCapability }]) => routeCapability)).toEqual([
      'diagramQuizAgent', 'diagramQuizAgent', 'escalation',
    ]);
  });
});

describe('diagram quiz model edits', () => {
  const longLabel = 'Graph memory follows relationships across source passages';
  const fullDiagram = `flowchart TD\nA["${longLabel}"] --> B[Done]`;
  const shortenedDiagram = applyMermaidLabelTooltips(fullDiagram).source;
  const editedDiagram = `${shortenedDiagram.split('\nclick ')[0].replace('Done', 'Finished')}\nclick A "#" "Answer revealed"`;
  const restoredDiagram = fullDiagram.replace('Done', 'Finished');

  it.each([
    ['mermaidParse', repair],
    ['duplicateOptions', rebalance],
    ['cutLabels', rebalance],
  ])('restores full trusted labels during %s repair', async (gateId, model) => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    question.diagrams[0] = shortenedDiagram;
    model.mockResolvedValue(gateId === 'mermaidParse'
      ? editedDiagram
      : [editedDiagram, ...question.diagrams.slice(1)]);
    await diagramQuizRepairStrategy.repair(candidate, [{
      gateId, severity: 'blocker', message: 'Fix diagram',
      repairTarget: { questionIndex: 0, diagramIndex: 0 },
    }], context, diagnostics());
    expect(model).toHaveBeenCalledWith('user', expect.objectContaining(
      gateId === 'mermaidParse' ? { brokenDiagram: fullDiagram } : {
        diagrams: expect.arrayContaining([fullDiagram]),
      },
    ));
    expect(question.diagrams[0]).toBe(restoredDiagram);
  });

  it('restores full trusted labels during refinement', async () => {
    const candidate = structuredClone(draft);
    candidate.questions[0].diagrams[0] = shortenedDiagram;
    const edited = structuredClone(candidate);
    edited.questions[0].diagrams[0] = editedDiagram;
    refine.mockResolvedValue(edited);
    const result = await diagramQuizRefinerStrategy.refine(candidate, {
      overallVerdict: 'revise',
      items: [{ itemIndex: 0, severity: 'blocker', issues: ['Improve the diagram'] }],
    }, context, diagnostics());
    expect(refine).toHaveBeenCalledWith('user', expect.objectContaining({
      draft: expect.objectContaining({
        questions: [expect.objectContaining({ diagrams: expect.arrayContaining([fullDiagram]) })],
      }),
    }));
    expect(result.questions[0].diagrams[0]).toBe(restoredDiagram);
  });
});

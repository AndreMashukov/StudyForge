import { describe, expect, it, vi } from 'vitest';
import { createEmptyDiagnostics, type ArtifactAgentContext } from '../artifact-definition';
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
      diagrams: [990, 330, 480, 26400].map(
        (count) => `flowchart TD\nA[Graph memory] --> B[${count} tokens]`,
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
});

describe('diagram quiz duplicate options', () => {
  it.each([
    ['Style --> Layout', 'Style --> Paint'],
    ['Stylesheet[CSS file] --> CSSOM', 'Stylesheet[CSS file] --> DOM'],
    ['Click --> Capture', 'Click --> Bubble'],
    ['A[Plan A] --> B[Plan B]', 'C[Plan C] --> D[Plan D]'],
    ['A[Start] -- B --> B[End]', 'A[Start] -- C --> C[End]'],
    ['A[Start] --> B[End]', 'A[Start] --> B((End))'],
    ['A[Start] --> B[End]', 'B[End] --> A[Start]'],
    ['A[Start] --> B[End]', 'A[Start] -.-> B[End]'],
  ])('preserves ordinary diagram statements such as %s', async (first, second) => {
    const candidate = structuredClone(draft);
    candidate.questions[0].diagrams = [first, second, 'X --> Y', 'X --> Z'].map(
      (line) => `flowchart TD\n${line}`,
    );
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([]);
  });

  it('finds the reversed-but-equivalent Tzivia association while preserving direction-sensitive questions', async () => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    question.question = 'Which diagram best represents the memory strategies compared in the source, including retrieval units and weaknesses?';
    question.diagrams = [
      'flowchart TD\nV[Vector Retrieval] --> U[Similar chunks]\nV --> W[Heavy maintenance]',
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
      'flowchart LR\nS[📤 Sender] -->|FIN| R[📥 Receiver]\nR -->|window opens ✅| S',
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
      'flowchart LR\nA[🚪 CLOSED] --> B[📤 SYN-SENT] --> C[✅ ESTABLISHED]',
      'flowchart LR\nA[🚪 CLOSED] --> B[👂 LISTEN] --> C[✅ ESTABLISHED]',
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
  ])('reports %s as identical', async (_case, first, second) => {
    const candidate = structuredClone(draft);
    candidate.questions[0].diagrams = [first, second, 'flowchart TD\nX --> Y', 'flowchart TD\nX --> Z'];
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual([
      expect.objectContaining({
        gateId: 'duplicateOptions',
        message: expect.stringContaining('looks identical to another option on screen'),
        repairTarget: { questionIndex: 0, diagramIndex: 1, comparedDiagramIndex: 0 },
      }),
    ]);
  });

  it('reports options that differ only in hidden label text and tells the repair model why', async () => {
    const candidate = structuredClone(draft);
    const question = candidate.questions[0];
    const options = [
      'Audit claim 95 percent as of 2026-04-10',
      'Audit claim 95 percent as of 2026-04-05',
      'Audit claim 78 percent as of 2026-04-10',
      'Audit claim 80 percent as of 2026-04-10',
    ].map((label) => `flowchart TD\nAudit["${label}"] --> Contested[Contested section]`);
    question.diagrams = [...options];

    const failures = await diagramQuizMermaidGate.run(candidate, context);
    expect(failures).toEqual([expect.objectContaining({
      gateId: 'duplicateOptions',
      severity: 'blocker',
      message: expect.stringContaining('labels longer than 28 characters are cut'),
      repairTarget: { questionIndex: 0, diagramIndex: 1, comparedDiagramIndex: 0 },
    })]);
    // The evaluation checks the saved form, where labels are already cut.
    await expect(diagramQuizMermaidGate.run(candidate, context)).resolves.toEqual(failures);

    rebalance.mockResolvedValue(options);
    await diagramQuizRepairStrategy.repair(candidate, failures, context, diagnostics());
    expect(rebalance).toHaveBeenLastCalledWith('user', expect.objectContaining({
      diagrams: options,
      validationError: failures[0].message,
    }));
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

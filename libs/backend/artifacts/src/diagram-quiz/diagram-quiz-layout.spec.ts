import { describe, expect, it } from 'vitest';
import { validateMermaidDiagram } from '../mermaid/validate-mermaid-diagram';
import {
  describeDiagramLayout,
  findLayoutOutliers,
  findUnevenLayouts,
} from './diagram-quiz-layout';

async function layoutOf(source: string) {
  const { drawing, error } = await validateMermaidDiagram(source);
  if (!drawing) throw new Error(error ?? 'The diagram has no drawing');
  return describeDiagramLayout(source, drawing);
}

const chain = 'flowchart TD\nA[One] --> B[Two]\nB --> C[Three]\nC --> D[Four]';
const fork = 'flowchart TD\nA[One] --> B[Two]\nB --> C[Three]\nB --> D[Four]';
const pairs = 'flowchart TD\nA[One] --> B[Two]\nC[Three] --> D[Four]';

describe('describeDiagramLayout', () => {
  it.each([
    [
      'other labels and IDs',
      chain,
      'flowchart TB\nW[Red] --> X[A much longer label]\nX --> Y[Blue]\nY --> Z[Grey]',
    ],
    [
      'a chain in reverse',
      chain,
      'flowchart TD\nD[Four] --> C[Three]\nC --> B[Two]\nB --> A[One]',
    ],
    [
      'another order of the lines',
      fork,
      'flowchart TD\nB[Two] --> D[Four]\nB --> C[Three]\nA[One] --> B',
    ],
  ])('is the same with %s', async (_, first, second) => {
    expect(await layoutOf(first)).toBe(await layoutOf(second));
  });

  it.each([
    ['a chain and a fork', chain, fork],
    [
      'a fork and a merge',
      fork,
      'flowchart TD\nA[One] --> C[Three]\nB[Two] --> C\nC --> D[Four]',
    ],
    ['a chain and separate pairs', chain, pairs],
    ['one box more', chain, `${chain}\nD --> E[Five]`],
    ['an arrow back to the start', chain, `${chain}\nD --> A`],
    ['another direction', chain, chain.replace('TD', 'LR')],
    [
      'boxes in a group',
      pairs,
      'flowchart TD\nsubgraph g[Group]\nA[One] --> B[Two]\nend\nC[Three] --> D[Four]',
    ],
    [
      'one message more',
      'sequenceDiagram\nA->>B: Ask\nB-->>A: Answer',
      'sequenceDiagram\nA->>B: Ask\nB-->>A: Answer\nA->>B: Thank',
    ],
  ])('differs between %s', async (_, first, second) => {
    expect(await layoutOf(first)).not.toBe(await layoutOf(second));
  });

  it('places a late input next to the box it leads to', async () => {
    expect(
      await layoutOf(
        'flowchart TD\nA[One] --> B[Two]\nB --> C[Three]\nD[Four] --> C',
      ),
    ).toContain('boxes per level 1-2-1');
  });

  it('copes with a box that points to itself and with a ring', async () => {
    expect(
      await layoutOf('flowchart TD\nA[One] --> A\nA --> B[Two]'),
    ).toContain('1-1, drawn downwards, 0 groups, 1 loops');
    expect(
      await layoutOf('flowchart TD\nA[One] --> B[Two]\nB --> A'),
    ).toContain('1-1, drawn downwards, 0 groups, 1 loops');
  });
});

describe('findLayoutOutliers', () => {
  it.each([
    [['a', 'a', 'a', 'a'], []],
    [['a', 'b', 'a', 'a'], [1]],
    [
      ['a', 'b', 'a', 'b'],
      [1, 3],
    ],
    [
      ['a', 'b', 'c', 'a'],
      [1, 2],
    ],
  ])('finds the options that differ in %j', (layouts, outliers) => {
    expect(findLayoutOutliers(layouts)).toEqual(outliers);
  });
});

describe('findUnevenLayouts', () => {
  const ask = (...diagrams: string[]) => ({
    question: 'Which diagram?',
    diagrams,
    correctAnswer: 0,
  });

  it('reports the option that differs as a warning, next to one that does not', async () => {
    const failures = await findUnevenLayouts([
      ask(chain, chain, chain, chain),
      ask(chain, chain, fork, chain),
    ]);
    expect(failures).toEqual([
      {
        gateId: 'unevenLayout',
        severity: 'warning',
        message: expect.stringContaining(
          'Question 2, diagram 3: arranged differently from diagram 1. Diagram 3 has boxes per level 1-1-2',
        ),
        path: 'questions[1].diagrams[2]',
        repairTarget: {
          questionIndex: 1,
          diagramIndex: 2,
          comparedDiagramIndex: 0,
        },
      },
    ]);
  });

  it('leaves out a question with an option that cannot be drawn', async () => {
    expect(
      await findUnevenLayouts([ask(chain, fork, 'not a diagram', chain)]),
    ).toEqual([]);
  });
});

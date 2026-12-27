import { describe, expect, it } from 'vitest';
import { validateMermaidDiagram } from '../mermaid/validate-mermaid-diagram';
import { areLookalikeDrawings } from './diagram-quiz-option-checks';

async function look(source: string) {
  const { drawing, error } = await validateMermaidDiagram(source);
  if (!drawing) throw new Error(error ?? 'The diagram has no drawing');
  return drawing;
}

const flowchart = (...lines: string[]) => ['flowchart TD', ...lines].join('\n');
const sequence = (...lines: string[]) =>
  ['sequenceDiagram', ...lines].join('\n');
const chain = flowchart('A[Timeout] --> B[One segment]', 'B --> C[Slow start]');
const decision = flowchart(
  'A{Full?} -->|yes| B[Probe]',
  'A -->|no| C[Send data]',
);
// Two boxes share a label, so only their arrows tell them apart.
const branches = flowchart(
  'T[Timeout] --> A[Incomplete] --> X[Retry note]',
  'S[Silence] --> B[Incomplete] --> Y[Gap note]',
);
const router = (id: string) => `${id}[Router]`;
const ring = `${['A', 'B', 'C', 'D'].map(router).join(' --> ')} --> A`;
const pairs = [
  `${router('A')} --> ${router('B')} --> A`,
  `${router('C')} --> ${router('D')} --> C`,
];
const handshake = sequence('C->>S: SYN', 'S-->>C: SYN-ACK', 'C->>S: ACK');

describe('areLookalikeDrawings', () => {
  it.each([
    [
      'one box label',
      chain,
      flowchart('A[Timeout] --> B[Half window]', 'B --> C[Slow start]'),
    ],
    [
      'one box label and the node IDs',
      chain,
      flowchart('X[Timeout] --> Y[Half window]', 'Y --> Z[Slow start]'),
    ],
    [
      'one box label that repeats another',
      chain,
      flowchart('A[Timeout] --> B[Timeout]', 'B --> C[Slow start]'),
    ],
    [
      'one box label behind equal boxes',
      branches,
      flowchart(
        'S[Silence] --> B[Incomplete] --> Y[Final note]',
        'T[Timeout] --> A[Incomplete] --> X[Retry note]',
      ),
    ],
    [
      'one arrow label',
      decision,
      flowchart('A{Full?} -->|yes| B[Probe]', 'A -->|maybe| C[Send data]'),
    ],
    [
      'the order of connected boxes',
      decision,
      flowchart('A{Full?} -->|no| C[Send data]', 'A -->|yes| B[Probe]'),
    ],
    [
      'shapes and layout direction',
      chain,
      'flowchart LR\nA[Timeout] --> B((One segment))\nB --> C{Slow start}',
    ],
    ['the thickness of the arrows', chain, chain.replaceAll('-->', '==>')],
    ['an invisible link', chain, `${chain}\nA ~~~ C`],
    [
      'the order of the statements of a ring of equal boxes',
      flowchart(ring),
      flowchart(
        `${router('C')} --> ${router('A')}`,
        `${router('B')} --> ${router('D')} --> C`,
        'A --> B',
      ),
    ],
    [
      'one message',
      handshake,
      sequence('C->>S: SYN', 'S-->>C: FIN', 'C->>S: ACK'),
    ],
    [
      'one participant',
      sequence('participant S as Server', 'C->>S: SYN', 'S-->>C: ACK'),
      sequence('participant S as Router', 'C->>S: SYN', 'S-->>C: ACK'),
    ],
    [
      'one class member',
      'classDiagram\nclass A {\n+read()\n}\nA --> B',
      'classDiagram\nclass A {\n+write()\n}\nA --> B',
    ],
    [
      'one more class member',
      'classDiagram\nclass A {\n+read()\n}\nA --> B',
      'classDiagram\nclass A {\n+read()\n+write()\n}\nA --> B',
    ],
  ])(
    'takes options that differ only in %s for lookalikes',
    async (_case, first, second) => {
      expect(areLookalikeDrawings(await look(first), await look(second))).toBe(
        true,
      );
      expect(areLookalikeDrawings(await look(second), await look(first))).toBe(
        true,
      );
    },
  );

  it.each([
    [
      'two box labels',
      chain,
      flowchart('A[Timeout] --> B[Half window]', 'B --> C[Avoidance]'),
    ],
    [
      'swapped box labels behind equal boxes',
      branches,
      flowchart(
        'T[Timeout] --> A[Incomplete] --> X[Gap note]',
        'S[Silence] --> B[Incomplete] --> Y[Retry note]',
      ),
    ],
    [
      'the boxes inside groups with the same title',
      flowchart(
        'subgraph F[Frame]\nA[x]\nB[y]\nend',
        'subgraph G[Frame]\nC[z]\nD[w]\nend',
        'F --> G',
      ),
      flowchart(
        'subgraph F[Frame]\nA[x]\nC[z]\nend',
        'subgraph G[Frame]\nB[y]\nD[w]\nend',
        'F --> G',
      ),
    ],
    [
      'a box label and an arrow label',
      decision,
      flowchart('A{Full?} -->|yes| B[Close]', 'A -->|maybe| C[Send data]'),
    ],
    [
      'swapped arrow labels',
      decision,
      flowchart('A{Full?} -->|no| B[Probe]', 'A -->|yes| C[Send data]'),
    ],
    [
      'a reversed arrow',
      chain,
      flowchart('A[Timeout] --> B[One segment]', 'C[Slow start] --> B'),
    ],
    [
      'an arrow to another box',
      chain,
      flowchart('A[Timeout] --> B[One segment]', 'A --> C[Slow start]'),
    ],
    [
      'the order of the steps',
      chain,
      flowchart('A[Timeout] --> C[Slow start]', 'C --> B[One segment]'),
    ],
    ['the type of an arrow', 'classDiagram\nA <|-- B', 'classDiagram\nA *-- B'],
    [
      'the line of a relationship',
      'classDiagram\nA <|-- B',
      'classDiagram\nA <|.. B',
    ],
    ['dotted arrows', chain, chain.replaceAll('-->', '-.->')],
    ['how equal boxes are connected', flowchart(ring), flowchart(...pairs)],
    [
      'the order of the messages',
      handshake,
      sequence('C->>S: ACK', 'S-->>C: SYN-ACK', 'C->>S: SYN'),
    ],
    [
      'the group around a box',
      flowchart('subgraph G[Memory]', 'A[Claim]', 'end', 'A --> B[Report]'),
      flowchart('subgraph G[Memory]', 'B[Report]', 'end', 'A[Claim] --> B'),
    ],
    [
      'the order of boxes without arrows',
      flowchart('A[First]', 'B[Second]', 'C[Third]'),
      flowchart('A[Second]', 'B[First]', 'C[Third]'),
    ],
    [
      'the class that has a member',
      'classDiagram\nclass A {\n+read()\n}\nclass B {\n+write()\n}\nA --> B',
      'classDiagram\nclass A {\n+write()\n}\nclass B {\n+read()\n}\nA --> B',
    ],
  ])('accepts options that differ in %s', async (_case, first, second) => {
    expect(areLookalikeDrawings(await look(first), await look(second))).toBe(
      false,
    );
    expect(areLookalikeDrawings(await look(second), await look(first))).toBe(
      false,
    );
  });

  it('gives up on very regular drawings instead of trying every pairing', async () => {
    const loose = Array.from({ length: 12 }, (_, i) => router(`R${i}`));
    const [first, second] = [
      await look(flowchart(...loose, ring)),
      await look(flowchart(...loose, ...pairs)),
    ];
    const startedAt = performance.now();
    expect(areLookalikeDrawings(first, second)).toBe(false);
    expect(performance.now() - startedAt).toBeLessThan(2000);
    expect(areLookalikeDrawings(first, first)).toBe(true);
  });
});

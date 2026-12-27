import { describe, expect, it } from 'vitest';
import { validateMermaidDiagram } from './validate-mermaid-diagram';

async function draw(source: string) {
  const { ok, drawing } = await validateMermaidDiagram(source);
  expect(ok).toBe(true);
  expect(drawing?.boxes.length).toBeGreaterThan(0);
  return drawing;
}

describe('describeMermaidDrawing', () => {
  it.each([
    [
      'a flowchart',
      `flowchart LR
        subgraph G["Edge"]
          A[Client] -->|asks| B{Ready?}
        end
        B -.-> G
        style A fill:#fff
        click A "#" "Client application"`,
      `flowchart LR
        subgraph S["Edge"]
          B["Client"] -->|asks| A{Ready?}
        end
        A -.-> S`,
    ],
    [
      'a sequence diagram',
      `sequenceDiagram
        participant C as Client
        actor S as Server
        C->>+S: SYN
        Note over C,S: Handshake
        S-->>-C: ACK
        create participant L as Log
        S->>L: Open`,
      `sequenceDiagram
        participant S as Client
        actor C as Server
        S->>+C: SYN
        Note over S,C: Handshake
        C-->>-S: ACK
        create participant X as Log
        C->>X: Open`,
    ],
    [
      'a class diagram',
      `classDiagram
        class A["Reader"] {
          +read() bool
        }
        class B["Writer"]
        A --> B : uses`,
      `classDiagram
        class B["Reader"] {
          +read() bool
        }
        class A["Writer"]
        B --> A : uses`,
    ],
    [
      'an ER diagram',
      `erDiagram
        a["Customer"]
        b["Order"]
        a ||--o{ b : places`,
      `erDiagram
        b["Customer"]
        a["Order"]
        b ||--o{ a : places`,
    ],
    [
      'a state diagram',
      `stateDiagram-v2
        state "Waiting" as A
        state "Done" as B
        [*] --> A
        A --> B : reply`,
      `stateDiagram-v2
        state "Waiting" as B
        state "Done" as A
        [*] --> B
        B --> A : reply`,
    ],
  ])('ignores IDs that the labels of %s hide', async (_type, first, second) => {
    expect(await draw(first)).toEqual(await draw(second));
  });

  it.each([
    [
      'node shapes',
      'flowchart TD\nA[Start] --> B[End]',
      'flowchart TD\nA[Start] --> B((End))',
    ],
    [
      'the layout direction',
      'flowchart TD\nA[Start] --> B[End]',
      'flowchart LR\nA[Start] --> B[End]',
    ],
    [
      'colors and hover text',
      'flowchart TD\nA[Start] --> B[End]',
      'flowchart TD\nA[Start] --> B[End]\nstyle A fill:#fff\nclick A "#" "Tip"',
    ],
    [
      'participant symbols',
      'sequenceDiagram\nparticipant A as User\nA->>B: Hi',
      'sequenceDiagram\nactor A as User\nA->>B: Hi',
    ],
  ])('leaves out %s', async (_part, first, second) => {
    expect(await draw(first)).toEqual(await draw(second));
  });

  it.each([
    ['IDs shown as labels', 'flowchart TD\nA --> B', 'flowchart TD\nA --> C'],
    [
      'labels that name the ID',
      'flowchart TD\nA[Plan A] --> B[End]',
      'flowchart TD\nC[Plan C] --> B[End]',
    ],
    [
      'arrow directions',
      'flowchart TD\nA[One]\nB[Two]\nA --> B',
      'flowchart TD\nA[One]\nB[Two]\nB --> A',
    ],
    [
      'line styles',
      'flowchart TD\nA[Start] --> B[End]',
      'flowchart TD\nA[Start] -.-> B[End]',
    ],
    [
      'group members',
      'flowchart TD\nsubgraph G[Group]\nA[One]\nend\nA --> B[Two]',
      'flowchart TD\nsubgraph G[Group]\nB[Two]\nend\nA[One] --> B',
    ],
    ['messages', 'sequenceDiagram\nA->>B: Hi', 'sequenceDiagram\nA->>B: Bye'],
    [
      'class members',
      'classDiagram\nclass A {\n+read()\n}\nA --> B',
      'classDiagram\nclass A {\n-read()\n}\nA --> B',
    ],
    [
      'ER cardinalities',
      'erDiagram\nA ||--o{ B : has',
      'erDiagram\nA ||--|{ B : has',
    ],
  ])('tells drawings with different %s apart', async (_part, first, second) => {
    expect(await draw(first)).not.toEqual(await draw(second));
  });
});

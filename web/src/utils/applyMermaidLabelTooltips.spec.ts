import { describe, expect, it } from 'vitest';
import { applyMermaidLabelTooltips } from './applyMermaidLabelTooltips';

describe('learner diagram labels', () => {
  it.each(['A["User click Confirm"]', 'A[Double click icon]'])(
    'preserves the entire node label %s',
    (node) => {
      const source = `flowchart TD\n${node} --> B[Done]`;
      expect(applyMermaidLabelTooltips(source).source).toBe(source);
    },
  );

  it('preserves the edge and full label after a semicolon inside a quote', () => {
    const label = 'Open the page; click Confirm to submit';
    const source = `flowchart TD\nA["${label}"] --> B[Done]`;
    const result = applyMermaidLabelTooltips(source);
    expect(result.source).toContain('"] --> B[Done]');
    expect(result.nodeTooltips.A).toBe(label);
  });

  it.each([
    'sequenceDiagram\nA->>B: Open the page; click Confirm "#" to submit',
    'stateDiagram-v2\nA --> B: Open the page; click Confirm "#" to submit',
  ])('preserves transition and message text', (source) => {
    expect(applyMermaidLabelTooltips(source).source).toBe(source);
  });
});

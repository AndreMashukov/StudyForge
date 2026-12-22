import { describe, expect, it } from 'vitest';
import { findInlineAnnotationRepairTargets, validateInlineAnnotationOutput } from '../document-html/inline-annotation-validator';
import { applyInlineAnnotationRepair, buildInlineAnnotationRepairPrompt } from './inline-annotation-repair';

const rules = [{ name: 'Mandarin', content: '```inline-annotation\n男子 [nánzǐ - man]\n```' }];

describe('localized inline annotation repair', () => {
  it('only inserts annotations at the intended source offsets', () => {
    const draft = '<pre><code>中</code></pre><p>在 [zài - in]（helper class）中。<strong>“把”</strong>。</p>';
    const targets = findInlineAnnotationRepairTargets(draft, rules);
    expect(buildInlineAnnotationRepairPrompt(targets)).toContain('（helper class）中。');
    const repaired = applyInlineAnnotationRepair(draft, targets, JSON.stringify({ annotations: [
      { index: 1, pinyin: 'bǎ', english: 'disposal marker' },
      { index: 0, pinyin: 'zhōng', english: 'inside' },
    ] }));
    expect(repaired).toBe('<pre><code>中</code></pre><p>在 [zài - in]（helper class）中 [zhōng - inside]。<strong>“把” [bǎ - disposal marker]</strong>。</p>');
    expect(validateInlineAnnotationOutput(repaired, rules)).toHaveLength(0);
  });

  it.each([
    { annotations: [] },
    { annotations: [{ index: 1, pinyin: 'zhōng', english: 'inside' }] },
    { annotations: [{ index: 0, pinyin: '中', english: 'inside' }] },
    { annotations: [{ index: 0, pinyin: 'zhōng', english: '<script>bad</script>' }] },
  ])('rejects incomplete or invalid annotation patches', (response) => {
    const draft = '<p>中</p>';
    const targets = findInlineAnnotationRepairTargets(draft, rules);
    expect(() => applyInlineAnnotationRepair(draft, targets, JSON.stringify(response))).toThrow();
  });
});

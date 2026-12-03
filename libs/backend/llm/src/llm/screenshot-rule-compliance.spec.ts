import { describe, expect, it } from 'vitest';
import { parseScreenshotRuleCompliance } from './screenshot-rule-compliance';

describe('parseScreenshotRuleCompliance', () => {
  it('accepts an explicit passing verdict', () => {
    expect(parseScreenshotRuleCompliance('{"passed":true}')).toEqual({
      passed: true,
    });
  });

  it('preserves failed rules and findings in fenced JSON', () => {
    expect(
      parseScreenshotRuleCompliance(
        '```json\n{"passed":false,"summary":"Missing pinyin"}\n```',
      ),
    ).toEqual({ passed: false, summary: 'Missing pinyin' });
  });

  it.each([
    '',
    'The draft looks good.',
    '{"passed":',
    '{"passed":true,}',
    '{}',
    '{"summary":"Missing annotations"}',
    '{"passed":"false"}',
    '{"passed":null}',
  ])('rejects an unavailable or invalid verdict: %s', (text) => {
    expect(() => parseScreenshotRuleCompliance(text)).toThrow();
  });
});

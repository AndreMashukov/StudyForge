export interface IScreenshotRuleCompliance {
  passed: boolean;
  summary?: string;
}

export function parseScreenshotRuleCompliance(
  text: string,
): IScreenshotRuleCompliance {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('Screenshot compliance review did not return JSON');
  }

  const parsed: unknown = JSON.parse(jsonMatch[0]);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('passed' in parsed) ||
    typeof parsed.passed !== 'boolean'
  ) {
    throw new Error(
      'Screenshot compliance review must return a boolean passed verdict',
    );
  }

  return {
    passed: parsed.passed,
    summary:
      'summary' in parsed && typeof parsed.summary === 'string'
        ? parsed.summary
        : undefined,
  };
}

const RUBRIC_LABELS: Record<string, string> = {
  critic_quality: 'Critic misses',
  source_grounding: 'Source grounding',
  unique_answer: 'Answer uniqueness',
  visual_clues: 'Visual balance',
};

/** Capitalize it with CSS, as a check without its own label comes in lower case. */
export function describeRubricCheck(check: string): string {
  return (
    RUBRIC_LABELS[check] ?? check.replace(/_\d+$/, '').replaceAll('_', ' ')
  );
}

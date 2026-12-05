export interface IQuizMathInstructionOptions {
  /**
   * `all`: question, options, items, chips and hint may hold formulas.
   * `question-and-hint`: diagram quizzes. Their answers are Mermaid diagrams,
   * which stay plain text.
   */
  scope?: 'all' | 'question-and-hint';
}

/**
 * Formulas in quiz text (see ADR 021). Quiz text is drawn with KaTeX, so a
 * generator writes LaTeX between dollar signs whenever the source material has
 * maths, and plain text otherwise. The JSON rule matters: single backslashes
 * are swallowed by JSON (`\frac` becomes a form feed) or make it invalid.
 */
export function buildQuizMathInstruction(
  options: IQuizMathInstructionOptions = {},
): string {
  const scope = options.scope ?? 'all';
  const where =
    scope === 'question-and-hint'
      ? '- Formulas go ONLY in `question` and `hint`. NEVER put a formula in a diagram, in Mermaid source or in `optionPlans`: diagrams stay plain text.'
      : '- Use `$$...$$` only inside `question`. In options, items, prompts, chips and hints use inline `$...$`.';

  return [
    '**FORMULAS (only when the source material uses maths):**',
    '- Write each formula in LaTeX between single dollar signs, for example `$x^2 + 1$` or `$\\frac{a}{b}$`. Do not use `\\(...\\)` or `\\[...\\]`.',
    where,
    '- Write a literal dollar sign (a price) as `\\$`.',
    '- In the JSON, write every LaTeX backslash twice: `"What is $\\\\frac{a}{b}$?"`.',
    '- Keep formulas short and valid LaTeX. Put plain words inside a formula in `\\text{...}`.',
    '- If the material has no maths, write plain text with no dollar signs.',
  ].join('\n');
}

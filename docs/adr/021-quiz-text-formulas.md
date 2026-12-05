# ADR 021: Quiz text can hold formulas

## Status

Accepted (2026-12-05).

## Context

Quiz questions, options, hints, sequence items and match chips were plain text everywhere, and the quiz generators were never told about LaTeX. Formulas already worked elsewhere: documents (KaTeX over HTML) and agent replies (markdown with `remark-math`, plus a web view on mobile).

Putting LaTeX in a quiz also hit a hidden problem. Models return quiz JSON, and JSON turns an un-doubled LaTeX backslash into something else:

- `\frac`, `\forall` become a form feed, `\theta`, `\times` a tab, `\nabla`, `\neq` a line feed: silently wrong text.
- `\alpha`, `\sqrt`, `\(`, `\underline` are not valid JSON escapes, so `JSON.parse` throws and the whole generation fails.

A cleanup step that repairs "missing commas between objects" also rewrote every `}{` to `}, {`, which breaks `\frac{a}{b}`.

## Decision

1. **Generators write formulas whenever the source material has maths.** All quiz prompts (regular, sequence, match, diagram plan and full) carry the same instruction: LaTeX between `$…$`, `$$…$$` only in the question, a literal dollar sign as `\$`, every backslash doubled in the JSON, plain text when there is no maths. No prompt has to be attached; the existing "Web Math Formula Rendering" prompt stays for documents.
2. **Diagram quizzes: question and hint only.** The four answers are Mermaid diagrams and stay plain text.
3. **Formulas are display-only.** Stored text is never changed, so grading (including sequence grading, which compares item text) is unaffected.
4. **Drawn everywhere quiz text is shown.**
   - Web: a `MathText` component (KaTeX) in the question header, hint, options, sequence items, match chips and **Progress** (question, hint, both answers, match pairs). Text without a formula is returned as the plain string, so most quizzes render as before. The list preview and search in Progress use the plain text.
   - Mobile: text with a formula is drawn by the web app's embed page in a web view; text without one stays a native `Text`. The page and web view are the ones agent replies use (`format: "mathText"`), so they need no new page, and it falls back to the plain text if the page cannot load. Diagram, sequence and match quizzes open on the web, so they get formulas from the web change.
5. **A small shared module** (`libs/shared-types/src/math-text.ts`) splits text into formula and plain segments (`$…$` follows Pandoc's rule, so "costs $5 and $10" stays text), restores commands that JSON swallowed, and doubles LaTeX backslashes in a model's JSON before it is parsed. Agent replies use the same repair.
6. **JSON parsing keeps formulas.** `JsonSanitizer.escapeLatexBackslashes` runs last in every quiz parse path. The "missing comma" repair only fires before an object that starts with a quoted key.
7. **Flashcards are out of scope** and come next, with the same building blocks.

## Considered Options

- **Only with a math prompt attached.** Every folder would need the prompt, and a quiz from a maths document would silently have plain-text maths without it. Rejected.
- **Render only, no generation change.** Formulas would appear only if hand-written or agent-created. Rejected.
- **Formulas inside diagram boxes (Mermaid KaTeX labels).** Needs changes to the generator, the label sanitizer and critic, and verifying rendering on web and in Progress. Rejected for now.
- **Native approximation on mobile** (`x²`, `√`). No web view and works offline, but fractions, matrices and integrals look wrong. Rejected.
- **Whole quiz card in a web view on mobile.** Fewer web views, but taps and selection move into the page. Rejected.
- **Markdown for quiz text.** Quiz text is plain strings used for grading, aria-labels and statistics labels; markdown would change what they mean. A formula splitter keeps them plain.

## Consequences

- A quiz made from maths material shows formulas in all four types on web, in Progress, and (for regular quizzes) in the mobile player, after the next app build with `react-native-webview`.
- The Progress list preview and search show the LaTeX source of a formula.
- Statistics labels that join several answers (match pairs, sequence order) are drawn per formula inside the joined text.
- A model that writes `\(…\)` instead of `$…$` is still drawn; one that forgets to double backslashes no longer fails the generation.
- Quizzes created before this change are unaffected: they have no formulas.

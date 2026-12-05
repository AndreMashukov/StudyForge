/**
 * Formulas in plain text (quiz questions, options, hints, sequence items, match
 * chips) and in agent replies. A formula is LaTeX between `$…$` or `\(…\)`
 * (inline), or `$$…$$` or `\[…\]` (display). It is display-only: the stored
 * text is never changed, so grading still compares the original strings.
 *
 * Quiz text reaches the app through JSON, which swallows LaTeX backslashes:
 * `\frac` arrives as a form feed plus "rac", `\theta` as a tab plus "heta".
 * `repairMathText` puts those back.
 *
 * No runtime imports: this module loads before the rest of shared-types.
 */

export interface IMathTextSegment {
  kind: 'text' | 'math';
  /** Text as written, or the LaTeX between the delimiters. */
  value: string;
  /** True for `$$…$$` and `\[…\]`. Always false for text. */
  display: boolean;
}

// Command names (without their first letter) that JSON turns into an escape
// when the backslash is not doubled: `\t`, `\n`, `\r`. `\f` and `\b` are
// restored everywhere, since they never belong in text.
const TAB_COMMANDS =
  'heta|au|imes|ext[a-z]*|anh|an|frac|binom|o|op|ilde|riangle|herefore|hinspace|ag';
const NEWLINE_COMMANDS =
  'abla|eq|e|u|otin|ot|i|eg|ewline|leq|geq|less|gtr|mid|parallel|subseteq|supseteq|exists|rightarrow|leftarrow|cong|sim|earrow|warrow|atural';
const CARRIAGE_RETURN_COMMANDS =
  'ho|ight[a-zA-Z]*|angle|floor|ceil|brace|brack';

const TAB_RE = new RegExp(`\\t(?=(?:${TAB_COMMANDS})(?![a-zA-Z]))`, 'g');
const NEWLINE_RE = new RegExp(`\\n(?=(?:${NEWLINE_COMMANDS})(?![a-zA-Z]))`, 'g');
const CARRIAGE_RETURN_RE = new RegExp(
  `\\r(?=(?:${CARRIAGE_RETURN_COMMANDS})(?![a-zA-Z]))`,
  'g',
);

/**
 * Where a formula may be, as loosely as repair needs: a lost `\n` can leave a
 * line break right after the opening `$`. A closing `$` before a digit is a
 * price ("costs $5 and $10"), not a delimiter.
 */
const REPAIR_SPAN_RE =
  /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$((?:\\[\s\S]|[^$\\])+?)\$(?!\d)/g;

/**
 * Formulas as they are rendered: no space after the opening `$` or before the
 * closing one, and no digit after the closing `$` (Pandoc's rule), so prices
 * stay text.
 */
const MATH_TOKEN_RE =
  /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?=[^\s$])((?:\\[\s\S]|[^$\\])*?[^\s$\\])\$(?!\d)/g;

function restoreSwallowedCommands(body: string): string {
  return body
    .replace(TAB_RE, '\\t')
    .replace(NEWLINE_RE, '\\n')
    .replace(CARRIAGE_RETURN_RE, '\\r');
}

/**
 * Puts back LaTeX commands that JSON escapes swallowed. Form feed and
 * backspace (from `\frac`, `\forall`, `\beta`, `\binom`) are restored anywhere;
 * tab, carriage return and line feed only inside a formula and only before a
 * known command name, so ordinary text keeps its tabs and line breaks.
 */
export function repairMathText(text: string): string {
  const restored = text.split('\f').join('\\f').split('\b').join('\\b');
  return restored.replace(
    REPAIR_SPAN_RE,
    (
      _whole,
      dollars: string | undefined,
      brackets: string | undefined,
      parens: string | undefined,
      inline: string | undefined,
    ) => {
      if (dollars !== undefined) return `$$${restoreSwallowedCommands(dollars)}$$`;
      if (brackets !== undefined) return `\\[${restoreSwallowedCommands(brackets)}\\]`;
      if (parens !== undefined) return `\\(${restoreSwallowedCommands(parens)}\\)`;
      return `$${restoreSwallowedCommands(inline ?? '')}$`;
    },
  );
}

const TAB_COMMAND_RE = new RegExp(`^t(?:${TAB_COMMANDS})$`);
const NEWLINE_COMMAND_RE = new RegExp(`^n(?:${NEWLINE_COMMANDS})$`);
const CARRIAGE_RETURN_COMMAND_RE = new RegExp(`^r(?:${CARRIAGE_RETURN_COMMANDS})$`);

/** True when `word` (the letters after a backslash) is a LaTeX command JSON would swallow. */
function isSwallowedLatexCommand(word: string): boolean {
  return (
    TAB_COMMAND_RE.test(word) ||
    NEWLINE_COMMAND_RE.test(word) ||
    CARRIAGE_RETURN_COMMAND_RE.test(word)
  );
}

/**
 * Makes LaTeX survive `JSON.parse` in a model's JSON reply by doubling its
 * backslashes, inside string literals only:
 *
 * - `\\`, `\"`, `\/` and a real `\uXXXX` are valid JSON and stay.
 * - `\f` and `\b` (from `\frac`, `\beta`) are always doubled: a model never
 *   means a form feed or a backspace.
 * - `\t`, `\n` and `\r` are doubled only when the word is a LaTeX command
 *   (`\theta`, `\nabla`, `\rho`), so a real `\n` line break stays one.
 * - Any other backslash (`\alpha`, `\sqrt`, `\(`, `\underline`) is not valid
 *   JSON and would make the whole reply fail to parse, so it is doubled too.
 */
export function escapeLatexBackslashesInJson(json: string): string {
  let out = '';
  let inString = false;
  for (let index = 0; index < json.length; index += 1) {
    const char = json[index];
    if (!inString) {
      if (char === '"') inString = true;
      out += char;
      continue;
    }
    if (char === '"') {
      inString = false;
      out += char;
      continue;
    }
    if (char !== '\\') {
      out += char;
      continue;
    }

    const next = json[index + 1];
    if (next === undefined) {
      out += '\\\\';
      break;
    }
    if (next === '\\' || next === '"' || next === '/') {
      out += char + next;
      index += 1;
      continue;
    }
    if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(json.slice(index + 2, index + 6))) {
      out += json.slice(index, index + 6);
      index += 5;
      continue;
    }
    if (next === 't' || next === 'n' || next === 'r') {
      const word = /^[a-zA-Z]+/.exec(json.slice(index + 1))?.[0] ?? '';
      if (!isSwallowedLatexCommand(word)) {
        out += char + next;
        index += 1;
        continue;
      }
    }
    // \f, \b, a swallowed command, or an invalid escape: keep the backslash as text.
    out += '\\\\';
  }
  return out;
}

/** `\$` is a literal dollar sign in text. */
function unescapeDollars(text: string): string {
  return text.split('\\$').join('$');
}

/**
 * Splits text into plain and formula segments. Does not repair: call
 * `repairMathText` first for text that went through JSON.
 */
export function splitMathText(text: string): IMathTextSegment[] {
  const segments: IMathTextSegment[] = [];
  const pushText = (value: string) => {
    if (value) {
      segments.push({ kind: 'text', value: unescapeDollars(value), display: false });
    }
  };

  let index = 0;
  for (const match of text.matchAll(MATH_TOKEN_RE)) {
    const start = match.index ?? 0;
    pushText(text.slice(index, start));
    const [, dollars, brackets, parens, inline] = match;
    const display = dollars !== undefined || brackets !== undefined;
    segments.push({
      kind: 'math',
      value: (dollars ?? brackets ?? parens ?? inline ?? '').trim(),
      display,
    });
    index = start + match[0].length;
  }
  pushText(text.slice(index));
  return segments;
}

/**
 * The text as plain characters, formulas left as their LaTeX source: for
 * places that cannot draw maths (offline fallback, accessibility labels).
 */
export function plainMathText(text: string): string {
  return unescapeDollars(repairMathText(text));
}

/** True when the text holds at least one formula (after repair). */
export function hasMathText(text: string): boolean {
  return splitMathText(repairMathText(text)).some(
    (segment) => segment.kind === 'math',
  );
}

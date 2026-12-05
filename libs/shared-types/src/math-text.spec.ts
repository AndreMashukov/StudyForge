import { describe, expect, it } from 'vitest';
import {
  escapeLatexBackslashesInJson,
  hasMathText,
  plainMathText,
  repairMathText,
  splitMathText,
} from './math-text';

// What JSON.parse makes of LaTeX whose backslashes were not doubled.
const parsedFromJson = (raw: string): string => JSON.parse(`"${raw}"`);

const math = (value: string, display = false) => ({ kind: 'math', value, display });
const text = (value: string) => ({ kind: 'text', value, display: false });

describe('splitMathText', () => {
  it('splits inline and display formulas from text', () => {
    expect(splitMathText('What is $x^2$ when $$y = 2x$$ holds?')).toEqual([
      text('What is '),
      math('x^2'),
      text(' when '),
      math('y = 2x', true),
      text(' holds?'),
    ]);
  });

  it('reads \\( \\) as inline and \\[ \\] as display', () => {
    expect(splitMathText('Let \\(a+b\\) and \\[\\int_0^1 x\\,dx\\]')).toEqual([
      text('Let '),
      math('a+b'),
      text(' and '),
      math('\\int_0^1 x\\,dx', true),
    ]);
  });

  it('keeps prices as text', () => {
    expect(splitMathText('It costs $5 and $10 a month.')).toEqual([
      text('It costs $5 and $10 a month.'),
    ]);
    expect(splitMathText('Between $5-$10.')).toEqual([text('Between $5-$10.')]);
  });

  it('shows an escaped dollar sign as a dollar sign', () => {
    expect(splitMathText('Pay \\$5 or \\$10, then $x$.')).toEqual([
      text('Pay $5 or $10, then '),
      math('x'),
      text('.'),
    ]);
  });

  it('returns text with no formulas as one segment, and nothing for empty text', () => {
    expect(splitMathText('Paris is the capital of France')).toEqual([
      text('Paris is the capital of France'),
    ]);
    expect(splitMathText('')).toEqual([]);
  });

  it('does not treat spaced dollars as a formula', () => {
    expect(splitMathText('a $ b $ c')).toEqual([text('a $ b $ c')]);
  });
});

describe('repairMathText', () => {
  it('restores commands lost to JSON escapes', () => {
    const damaged = parsedFromJson(
      'Area $\\frac{a}{b}$, $\\beta \\theta \\rho$, $\\nabla f \\neq 0$, $$\\times \\to$$',
    );
    expect(damaged).toContain('\f');
    expect(repairMathText(damaged)).toBe(
      'Area $\\frac{a}{b}$, $\\beta \\theta \\rho$, $\\nabla f \\neq 0$, $$\\times \\to$$',
    );
  });

  it('repairs inside \\( \\) and \\[ \\] too', () => {
    const damaged = parsedFromJson('\\\\(\\\\theta\\\\) and \\\\[\\\\nabla f\\\\]');
    expect(repairMathText(damaged)).toBe('\\(\\theta\\) and \\[\\nabla f\\]');
  });

  it('keeps tabs and line breaks in ordinary text and in prices', () => {
    const plain = 'Step 1:\tread\nStep 2: costs $5\nnext, then $10 more';
    expect(repairMathText(plain)).toBe(plain);
  });

  it('does not touch a line break that is not before a known command', () => {
    expect(repairMathText('$a\nb$')).toBe('$a\nb$');
  });

  it('leaves well-formed formulas unchanged', () => {
    const fine = 'Solve $\\frac{1}{2} + \\sqrt{x}$ and $$\\sum_{i=1}^n i$$';
    expect(repairMathText(fine)).toBe(fine);
  });
});

describe('hasMathText', () => {
  it('detects formulas, including damaged ones', () => {
    expect(hasMathText('What is $x^2$?')).toBe(true);
    expect(hasMathText(parsedFromJson('$\\frac{a}{b}$'))).toBe(true);
    expect(hasMathText('Paris is in France')).toBe(false);
    expect(hasMathText('It costs $5 and $10')).toBe(false);
  });
});

describe('escapeLatexBackslashesInJson', () => {
  // A model's reply with single backslashes, as it arrives from the API.
  const parse = (raw: string): unknown => JSON.parse(escapeLatexBackslashesInJson(raw));

  it('keeps single-backslash LaTeX in a string, including commands that would throw or be swallowed', () => {
    const latex = String.raw`$\frac{a}{b}$ $\theta$ $\alpha$ $\sqrt{2}$ $\nabla f \neq 0$ $\beta \times \rho$ $\underline{x}$ $\Delta$ \(x\) \[y\]`;
    expect(parse(`{"q":"${latex}"}`)).toEqual({ q: latex });
  });

  it('leaves already doubled backslashes alone', () => {
    const doubled = String.raw`{"q":"$\\frac{a}{b}$ and $\\nabla f$"}`;
    expect(parse(doubled)).toEqual({ q: String.raw`$\frac{a}{b}$ and $\nabla f$` });
  });

  it('keeps real JSON escapes', () => {
    expect(parse(String.raw`{"q":"line one\nnext line\tthere \"quoted\" é a\/b"}`)).toEqual({
      q: 'line one\nnext line\tthere "quoted" é a/b',
    });
  });

  it('only touches string literals', () => {
    expect(escapeLatexBackslashesInJson(String.raw`{"a": 1}\x`)).toBe(String.raw`{"a": 1}\x`);
  });

  it('handles a dangling backslash at the end of a truncated reply', () => {
    expect(escapeLatexBackslashesInJson('{"q":"x\\')).toBe('{"q":"x\\\\');
  });
});

describe('plainMathText', () => {
  it('keeps formulas as source, repairs swallowed commands and unescapes dollars', () => {
    // JSON.parse swallowed the backslash of \frac; \$ is written directly.
    const damaged = `Pay \\$5: ${parsedFromJson('$\\frac{a}{b}$')}`;
    expect(plainMathText(damaged)).toBe('Pay $5: $\\frac{a}{b}$');
    expect(plainMathText('Plain text')).toBe('Plain text');
  });
});

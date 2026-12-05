import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MathText } from './MathText';

const render = (text: string) => renderToStaticMarkup(<MathText text={text} />);

describe('MathText', () => {
  it('returns plain text unchanged', () => {
    expect(render('Paris is the capital of France')).toBe('Paris is the capital of France');
  });

  it('keeps prices as text and shows an escaped dollar sign as a dollar sign', () => {
    expect(render('It costs $5 and $10')).toBe('It costs $5 and $10');
    expect(render('Pay \\$5')).toBe('Pay $5');
  });

  it('draws inline and display formulas with KaTeX', () => {
    const html = render('What is $\\frac{d}{dx}x^2$ when $$y = 2x$$?');
    expect(html).toContain('class="katex"');
    expect(html).toContain('katex-display');
    expect(html).toContain('What is ');
    expect(html).not.toContain('$\\frac');
  });

  it('repairs commands that JSON swallowed before drawing', () => {
    const damaged = JSON.parse('"What is $\\frac{a}{b}$ and $\\theta$?"') as string;
    expect(damaged).toContain('\f');
    const html = render(damaged);
    expect(html).toContain('class="katex"');
    expect(html).not.toContain('katex-error');
  });

  it('shows a bad formula instead of throwing', () => {
    expect(() => render('Broken $\\notacommand{$ here')).not.toThrow();
  });
});

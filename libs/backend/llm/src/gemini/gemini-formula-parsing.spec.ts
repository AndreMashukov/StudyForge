import { describe, expect, it } from 'vitest';
import { GeminiService } from './gemini';

// Replies as a model writes them: LaTeX with single backslashes inside JSON.
describe('quiz replies with formulas', () => {
  it('parses a quiz', () => {
    const raw = String.raw`{"title":"Calculus","questions":[{"question":"What is $\frac{d}{dx}x^2$?","options":["$2x$","$\alpha x$","$\sqrt{x}$","$\nabla f$"],"correctAnswer":0,"hint":"Power rule: $\frac{d}{dx}x^n$"}]}`;
    const quiz = GeminiService.parseQuizResponseFromText(raw);
    expect(quiz.questions[0].question).toBe(String.raw`What is $\frac{d}{dx}x^2$?`);
    expect(quiz.questions[0].options[3]).toBe(String.raw`$\nabla f$`);
  });

  it('parses a sequence quiz', () => {
    const question = (n: number) =>
      String.raw`{"question":"Order the steps to solve $ax^2 + bx + c = ${n}$","items":["Identify $a$, $b$, $c$","Compute $\Delta = b^2 - 4ac$","Write $x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$","Simplify the roots"],"hint":"Start with the discriminant"}`;
    const raw = `{"title":"Solve","questions":[${[0, 1, 2, 3, 4].map(question).join(',')}]}`;
    const quiz = GeminiService.parseSequenceQuizResponseFromText(raw);
    expect(quiz.questions).toHaveLength(5);
    expect(quiz.questions[0].items).toEqual([
      'Identify $a$, $b$, $c$',
      String.raw`Compute $\Delta = b^2 - 4ac$`,
      String.raw`Write $x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$`,
      'Simplify the roots',
    ]);
  });

  it('parses a match quiz', () => {
    const question = (n: number) =>
      String.raw`{"question":"Match each derivative ${n}","prompts":[{"id":"p1","text":"$\frac{d}{dx}x^2$"},{"id":"p2","text":"$\frac{d}{dx}\sin x$"},{"id":"p3","text":"$\frac{d}{dx}e^x$"},{"id":"p4","text":"$\frac{d}{dx}\ln x$"}],"options":[{"id":"o1","text":"$2x$","correctPromptId":"p1"},{"id":"o2","text":"$\cos x$","correctPromptId":"p2"},{"id":"o3","text":"$e^x$","correctPromptId":"p3"},{"id":"o4","text":"$\frac{1}{x}$","correctPromptId":"p4"}],"hint":"Recall the standard derivatives"}`;
    const raw = `{"title":"Match","questions":[${[1, 2, 3].map(question).join(',')}]}`;
    const quiz = GeminiService.parseMatchQuizResponseFromText(raw);
    expect(quiz.questions).toHaveLength(3);
    expect(quiz.questions[0].prompts[1].text).toBe(String.raw`$\frac{d}{dx}\sin x$`);
    expect(quiz.questions[0].options[1].text).toBe(String.raw`$\cos x$`);
  });

  it('parses a diagram quiz question and hint with formulas', () => {
    const raw = String.raw`{"title":"Physics","questions":[{"question":"Which diagram shows $F = ma$?","hint":"Force is $\frac{dp}{dt}$","diagrams":["graph TD\n  A[Force] --> B[Acceleration]","graph TD\n  A[Mass] --> B[Force]","graph TD\n  A[Speed] --> B[Time]","graph TD\n  A[Heat] --> B[Light]"],"correctAnswer":0}]}`;
    const quiz = GeminiService.parseDiagramQuizResponseFromText(raw);
    expect(quiz.questions[0].question).toBe('Which diagram shows $F = ma$?');
    expect(quiz.questions[0].hint).toBe(String.raw`Force is $\frac{dp}{dt}$`);
    expect(quiz.questions[0].diagrams[0]).toContain('A[Force]');
  });
});

import { describe, expect, it } from 'vitest';
import {
  extractBalancedJsonObject,
  parseQuizJson,
  repairQuizJsonEnvelope,
} from './quiz-response-parser';

const SAMPLE_QUESTION = `{
      "question": "What is machine learning?",
      "options": ["A", "B", "C", "D"],
      "correctAnswer": 0,
      "hint": "Think about learning from data."
    }`;

describe('repairQuizJsonEnvelope', () => {
  it('wraps bare title string before questions array (MiniMax M3 pattern)', () => {
    const raw = `"Machine Learning Quiz",
  "questions": [
    ${SAMPLE_QUESTION}
  ]
}`;
    const repaired = repairQuizJsonEnvelope(raw);
    expect(repaired.startsWith('{"title":"Machine Learning Quiz","questions":[')).toBe(true);
    expect(JSON.parse(repaired).title).toBe('Machine Learning Quiz');
  });

  it('adds missing outer brace when title key is present', () => {
    const raw = `"title": "Machine Learning Quiz",
  "questions": [
    ${SAMPLE_QUESTION}
  ]
}`;
    const repaired = repairQuizJsonEnvelope(raw);
    expect(repaired.startsWith('{')).toBe(true);
    expect(JSON.parse(repaired).questions).toHaveLength(1);
  });
});

describe('extractBalancedJsonObject', () => {
  it('returns the outer object, not the first nested question object', () => {
    const text = `{"title":"Quiz","questions":[${SAMPLE_QUESTION},${SAMPLE_QUESTION}]}`;
    expect(extractBalancedJsonObject(text)).toBe(text);
  });
});

describe('parseQuizJson', () => {
  it('parses valid quiz JSON', () => {
    const raw = `{"title":"Quiz","questions":[${SAMPLE_QUESTION}]}`;
    const parsed = parseQuizJson(raw);
    expect(parsed.title).toBe('Quiz');
    expect(parsed.questions).toHaveLength(1);
  });

  it('parses MiniMax-style bare title without outer wrapper', () => {
    const raw = `"Machine Learning Fundamentals Quiz",
  "questions": [
    ${SAMPLE_QUESTION},
    {
      "question": "What is supervised learning?",
      "options": ["A", "B", "C", "D"],
      "correctAnswer": 1,
      "hint": "Think about labels."
    }
  ]
}`;
    const parsed = parseQuizJson(raw);
    expect(parsed.title).toBe('Machine Learning Fundamentals Quiz');
    expect(parsed.questions).toHaveLength(2);
  });

  it('strips thinking wrappers before parsing', () => {
    const raw = `<mm:think>planning</mm:think>
"title": "Wrapped Quiz",
  "questions": [
    ${SAMPLE_QUESTION}
  ]
}`;
    const parsed = parseQuizJson(raw);
    expect(parsed.title).toBe('Wrapped Quiz');
  });
});

describe('parseQuizJson with formulas', () => {
  it('keeps LaTeX written with single backslashes in questions and options', () => {
    const raw = String.raw`{
      "title": "Derivatives",
      "questions": [
        {
          "question": "What is $\frac{d}{dx}x^2$ at $x = \theta$?",
          "options": ["$2x$", "$\alpha x$", "$\sqrt{x}$", "$\nabla f$"],
          "correctAnswer": 0,
          "hint": "Use the power rule: $\frac{d}{dx}x^n = nx^{n-1}$."
        }
      ]
    }`;
    const quiz = parseQuizJson(raw);
    expect(quiz.questions[0].question).toBe(String.raw`What is $\frac{d}{dx}x^2$ at $x = \theta$?`);
    expect(quiz.questions[0].options).toEqual(['$2x$', String.raw`$\alpha x$`, String.raw`$\sqrt{x}$`, String.raw`$\nabla f$`]);
    expect(quiz.questions[0].hint).toContain(String.raw`$\frac{d}{dx}x^n`);
  });

  it('still reads a reply whose backslashes are already doubled', () => {
    const raw = String.raw`{"title":"T","questions":[{"question":"$\\frac{a}{b}$?","options":["a","b","c","d"],"correctAnswer":1}]}`;
    expect(parseQuizJson(raw).questions[0].question).toBe(String.raw`$\frac{a}{b}$?`);
  });
});

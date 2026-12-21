import { describe, expect, it } from 'vitest';
import {
  buildShuffledOrder,
  shuffleDiagramQuizQuestionOptions,
  shuffleDiagramQuizResponseOptions,
  shuffleQuizQuestionOptions,
  shuffleQuizResponseOptions,
  type RandomSource,
} from './answer-option-shuffle';

/** Deterministic PRNG (mulberry32) so failures are reproducible. */
function seededRandom(seed: number): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OPTIONS = ['correct', 'wrong one', 'wrong two', 'wrong three'];

describe('buildShuffledOrder', () => {
  it('returns a permutation of every index', () => {
    const random = seededRandom(1);
    for (let run = 0; run < 50; run += 1) {
      expect([...buildShuffledOrder(4, random)].sort()).toEqual([0, 1, 2, 3]);
    }
  });

  it('can place index 0 in every position', () => {
    const random = seededRandom(2);
    const positions = new Set<number>();
    for (let run = 0; run < 200; run += 1) {
      positions.add(buildShuffledOrder(4, random).indexOf(0));
    }
    expect([...positions].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe('shuffleQuizQuestionOptions', () => {
  it('keeps correctAnswer pointing at the correct option text', () => {
    const random = seededRandom(3);
    for (let run = 0; run < 200; run += 1) {
      const shuffled = shuffleQuizQuestionOptions(
        { question: 'Q?', options: OPTIONS, correctAnswer: 0 },
        random,
      );
      expect(shuffled.options[shuffled.correctAnswer]).toBe('correct');
      expect([...shuffled.options].sort()).toEqual([...OPTIONS].sort());
    }
  });

  it('tracks a correct answer the model placed somewhere other than index 0', () => {
    const options = ['wrong one', 'wrong two', 'correct', 'wrong three'];
    const random = seededRandom(4);
    for (let run = 0; run < 100; run += 1) {
      const shuffled = shuffleQuizQuestionOptions(
        { question: 'Q?', options, correctAnswer: 2 },
        random,
      );
      expect(shuffled.options[shuffled.correctAnswer]).toBe('correct');
    }
  });

  it('spreads correct answers across all four positions', () => {
    const random = seededRandom(5);
    const counts = [0, 0, 0, 0];
    const runs = 4000;
    for (let run = 0; run < runs; run += 1) {
      const shuffled = shuffleQuizQuestionOptions(
        { question: 'Q?', options: OPTIONS, correctAnswer: 0 },
        random,
      );
      counts[shuffled.correctAnswer] += 1;
    }
    for (const count of counts) {
      expect(count / runs).toBeGreaterThan(0.2);
      expect(count / runs).toBeLessThan(0.3);
    }
  });

  it('keeps other fields and does not mutate the input', () => {
    const question = {
      question: 'Q?',
      options: [...OPTIONS],
      correctAnswer: 0,
      hint: 'a hint',
      knowledge: {
        subjectName: 'S',
        knowledgeDomainName: 'D',
        topicTags: ['t'],
      },
    };
    const shuffled = shuffleQuizQuestionOptions(question, seededRandom(6));
    expect(shuffled.hint).toBe('a hint');
    expect(shuffled.knowledge).toEqual(question.knowledge);
    expect(shuffled.question).toBe('Q?');
    expect(question.options).toEqual(OPTIONS);
    expect(question.correctAnswer).toBe(0);
  });

  it.each([-1, 4, 1.5, Number.NaN])(
    'returns the question unchanged when correctAnswer is %s',
    (correctAnswer) => {
      const question = { question: 'Q?', options: OPTIONS, correctAnswer };
      expect(shuffleQuizQuestionOptions(question, seededRandom(7))).toBe(
        question,
      );
    },
  );
});

describe('shuffleQuizResponseOptions', () => {
  it('shuffles every question and keeps the title', () => {
    const response = {
      title: 'Quiz',
      questions: Array.from({ length: 10 }, (_, index) => ({
        question: `Q${index}?`,
        options: [`correct ${index}`, 'w1', 'w2', 'w3'],
        correctAnswer: 0,
      })),
    };
    const shuffled = shuffleQuizResponseOptions(response, seededRandom(8));
    expect(shuffled.title).toBe('Quiz');
    shuffled.questions.forEach((question, index) => {
      expect(question.options[question.correctAnswer]).toBe(
        `correct ${index}`,
      );
    });
    expect(
      new Set(shuffled.questions.map((question) => question.correctAnswer))
        .size,
    ).toBeGreaterThan(1);
  });
});

describe('shuffleDiagramQuizQuestionOptions', () => {
  const diagrams = [
    'flowchart TD\n  A-->B',
    'flowchart TD\n  B-->A',
    'flowchart TD\n  A-->C',
    'flowchart TD\n  C-->A',
  ];
  const labels = ['label A-B', 'label B-A', 'label A-C', 'label C-A'];

  it('keeps correctAnswer pointing at the correct diagram', () => {
    const random = seededRandom(9);
    for (let run = 0; run < 200; run += 1) {
      const shuffled = shuffleDiagramQuizQuestionOptions(
        { question: 'Q?', diagrams, correctAnswer: 0 },
        random,
      );
      expect(shuffled.diagrams[shuffled.correctAnswer]).toBe(diagrams[0]);
      expect(shuffled.diagramLabels).toBeUndefined();
    }
  });

  it('moves diagramLabels with their diagrams', () => {
    const random = seededRandom(10);
    for (let run = 0; run < 100; run += 1) {
      const shuffled = shuffleDiagramQuizQuestionOptions(
        { question: 'Q?', diagrams, diagramLabels: labels, correctAnswer: 0 },
        random,
      );
      shuffled.diagrams.forEach((diagram, index) => {
        expect(shuffled.diagramLabels?.[index]).toBe(
          labels[diagrams.indexOf(diagram)],
        );
      });
    }
  });

  it('returns the question unchanged when labels do not line up with diagrams', () => {
    const question = {
      question: 'Q?',
      diagrams,
      diagramLabels: ['only one label'],
      correctAnswer: 0,
    };
    expect(shuffleDiagramQuizQuestionOptions(question, seededRandom(11))).toBe(
      question,
    );
  });

  it('returns the question unchanged when correctAnswer is out of range', () => {
    const question = { question: 'Q?', diagrams, correctAnswer: 7 };
    expect(shuffleDiagramQuizQuestionOptions(question, seededRandom(12))).toBe(
      question,
    );
  });
});

describe('shuffleDiagramQuizResponseOptions', () => {
  it('shuffles every question', () => {
    const response = {
      title: 'Diagram quiz',
      questions: Array.from({ length: 8 }, (_, index) => ({
        question: `Q${index}?`,
        diagrams: [`correct ${index}`, 'w1', 'w2', 'w3'],
        correctAnswer: 0,
        hint: `hint ${index}`,
      })),
    };
    const shuffled = shuffleDiagramQuizResponseOptions(
      response,
      seededRandom(13),
    );
    shuffled.questions.forEach((question, index) => {
      expect(question.diagrams[question.correctAnswer]).toBe(
        `correct ${index}`,
      );
      expect(question.hint).toBe(`hint ${index}`);
    });
  });
});

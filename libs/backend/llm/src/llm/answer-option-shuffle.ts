/**
 * Server-side answer shuffling for multiple-choice quizzes.
 *
 * Generation prompts ask the model to put the correct option first. Asking the
 * model to place the answer at a random index instead was unreliable: weaker
 * models wrote the requested `correctAnswer` index but left the correct text in
 * a different slot, which saved quizzes with wrong answer keys. Shuffling here
 * moves the option and its index together, so they cannot drift apart.
 */

/** Returns a float in [0, 1), like Math.random. Injected in tests. */
export type RandomSource = () => number;

export interface IShuffleableQuizQuestion {
  options: string[];
  correctAnswer: number;
}

export interface IShuffleableDiagramQuizQuestion {
  diagrams: string[];
  correctAnswer: number;
  diagramLabels?: string[];
}

/**
 * Fisher–Yates permutation of `[0, count)`. `order[newIndex]` is the old index
 * of the option that ends up at `newIndex`.
 */
export function buildShuffledOrder(
  count: number,
  random: RandomSource = Math.random,
): number[] {
  const order = Array.from({ length: count }, (_, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function isValidAnswerIndex(correctAnswer: number, optionCount: number): boolean {
  return (
    Number.isInteger(correctAnswer) &&
    correctAnswer >= 0 &&
    correctAnswer < optionCount
  );
}

function applyOrder<T>(items: readonly T[], order: readonly number[]): T[] {
  return order.map((oldIndex) => items[oldIndex]);
}

/**
 * Shuffle one text quiz question's options and remap `correctAnswer` to the
 * correct option's new position. A question whose `correctAnswer` is not a
 * valid index is returned unchanged: there is no answer to keep track of.
 */
export function shuffleQuizQuestionOptions<T extends IShuffleableQuizQuestion>(
  question: T,
  random: RandomSource = Math.random,
): T {
  const { options, correctAnswer } = question;
  if (!isValidAnswerIndex(correctAnswer, options.length)) {
    return question;
  }
  const order = buildShuffledOrder(options.length, random);
  return {
    ...question,
    options: applyOrder(options, order),
    correctAnswer: order.indexOf(correctAnswer),
  };
}

/**
 * Shuffle one diagram quiz question's diagrams, moving `diagramLabels` with
 * them. A question is returned unchanged when its `correctAnswer` is not a
 * valid index, or when its labels do not line up one-to-one with its diagrams
 * (there would be no way to tell which diagram each label belongs to).
 */
export function shuffleDiagramQuizQuestionOptions<
  T extends IShuffleableDiagramQuizQuestion,
>(question: T, random: RandomSource = Math.random): T {
  const { diagrams, correctAnswer, diagramLabels } = question;
  if (!isValidAnswerIndex(correctAnswer, diagrams.length)) {
    return question;
  }
  if (diagramLabels && diagramLabels.length !== diagrams.length) {
    return question;
  }
  const order = buildShuffledOrder(diagrams.length, random);
  return {
    ...question,
    diagrams: applyOrder(diagrams, order),
    correctAnswer: order.indexOf(correctAnswer),
    ...(diagramLabels
      ? { diagramLabels: applyOrder(diagramLabels, order) }
      : {}),
  };
}

/** Shuffle every question of a generated text quiz. */
export function shuffleQuizResponseOptions<
  R extends { questions: IShuffleableQuizQuestion[] },
>(response: R, random: RandomSource = Math.random): R {
  return {
    ...response,
    questions: response.questions.map((question) =>
      shuffleQuizQuestionOptions(question, random),
    ),
  };
}

/** Shuffle every question of a generated diagram quiz. */
export function shuffleDiagramQuizResponseOptions<
  R extends { questions: IShuffleableDiagramQuizQuestion[] },
>(response: R, random: RandomSource = Math.random): R {
  return {
    ...response,
    questions: response.questions.map((question) =>
      shuffleDiagramQuizQuestionOptions(question, random),
    ),
  };
}

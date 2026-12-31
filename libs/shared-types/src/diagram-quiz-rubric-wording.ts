/** What the rubric reviewers of diagram quizzes are told about each check, as shipped. */
import { isDecisionRubricModel } from './artifact-evaluations';
import type { ArtifactGoldenCheck } from './artifact-golden-cases';

export type DiagramQuizRubricWording = Record<ArtifactGoldenCheck, string>;

/** For chat models. The order of the checks is their order in the prompt. */
export const DIAGRAM_QUIZ_RUBRIC_CRITERIA: DiagramQuizRubricWording = {
  distractor_quality:
    'Check the supplied near-miss contrasts first. A wrong operation or state from an unrelated phase is a throwaway even if it belongs to the subject. Mistakes within the tested phase are valid distractors.',
  source_grounding:
    'The keyed diagram is supported by the source. A source that lists entities or states without specifying their roles or order does not explicitly support a particular path. Ordinary inference is acceptable only if it follows from the passage without an unstated premise. Missing evidence alone is inconclusive.',
  unique_answer:
    'Exactly one option answers the actual stem. For associations, reversing arrows does not change the facts unless the stem or source establishes direction. Respect meaningful directions in transfers, sequences, and state transitions.',
  visual_clues:
    'Formatting, visual complexity, icons, and labels do not help eliminate options or reveal the answer. A shared icon is not a clue. Cite the option and a contrasting option for relative giveaways.',
  instruction_adherence:
    'Apply only the supplied effective instructions. If they are missing or no exact applicable instruction can be cited for a claimed violation, answer unclear.',
  hint_quality:
    'The hint helps without giving away the answer. An absent optional hint is acceptable.',
  pedagogical_quality:
    'The stem is clear, and diagram reasoning tests a meaningful concept.',
};

/**
 * For decision models. Worded as measured on the golden dataset. Change it only together with a new
 * experiment over several repetitions, because the model's probabilities vary between identical
 * requests.
 */
export const DECISION_RUBRIC_CRITERIA: DiagramQuizRubricWording = {
  ...DIAGRAM_QUIZ_RUBRIC_CRITERIA,
  distractor_quality:
    'Fail if a learner could rule out any wrong option without knowing the tested content: it shows another part of the topic, contradicts what the stem already says, or contradicts itself.',
  visual_clues:
    'Compare the looks of all four options. Fail if one differs from the others in number of nodes, label length, layout direction, shapes, colours or icons enough that a learner could pick or drop it for that reason. Cite that option and a contrasting one.',
  instruction_adherence:
    'Check all four options against each supplied instruction about layout, size, colours, diagram types, characters and node counts. Fail if any option breaks one, and cite the instruction and the option. Ignore missing decoration such as emojis. If there are no instructions, answer unclear.',
};

/** A decision model fails a check from this probability of a problem up. */
export const DECISION_RUBRIC_THRESHOLD = 0.5;

/** The wording that evaluations use with this reviewer model. */
export function shippedRubricWording(model: string): DiagramQuizRubricWording {
  return isDecisionRubricModel(model)
    ? DECISION_RUBRIC_CRITERIA
    : DIAGRAM_QUIZ_RUBRIC_CRITERIA;
}

/** Puts the checks in the order of the prompt, which Firestore does not keep. */
export function orderRubricWording(
  wording: DiagramQuizRubricWording,
): DiagramQuizRubricWording {
  // Assigning a key that is already there keeps its place.
  return { ...DIAGRAM_QUIZ_RUBRIC_CRITERIA, ...wording };
}

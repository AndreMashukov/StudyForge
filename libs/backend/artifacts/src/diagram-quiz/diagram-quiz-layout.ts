import type { DiagramQuizQuestion } from '@shared-types';
import type { ArtifactGateFailure } from '../artifact-definition';
import type { IMermaidDrawing } from '../mermaid/describe-mermaid-drawing';
import { validateMermaidDiagram } from '../mermaid/validate-mermaid-diagram';

type Arrow = [from: number, to: number];

/** Split off the arrows that close a loop. Mermaid draws them backwards, without a new level. */
function splitLoops(boxCount: number, arrows: Arrow[]) {
  const forward: Arrow[] = [];
  let loops = 0;
  const state = new Array<'new' | 'open' | 'done'>(boxCount).fill('new');
  const visit = (box: number): void => {
    state[box] = 'open';
    for (const arrow of arrows) {
      if (arrow[0] !== box) continue;
      if (state[arrow[1]] === 'open') {
        loops += 1;
        continue;
      }
      forward.push(arrow);
      if (state[arrow[1]] === 'new') visit(arrow[1]);
    }
    state[box] = 'done';
  };
  state.forEach((_, box) => {
    if (state[box] === 'new') visit(box);
  });
  return { forward, loops };
}

/** How many boxes each level holds, from the first level to the last. */
function countBoxesPerLevel(boxes: number[], arrows: Arrow[]): number[] {
  const levels = new Map(boxes.map((box) => [box, 0]));
  const levelOf = (box: number) => levels.get(box) ?? 0;
  // Without loops, no path is longer than the number of boxes.
  boxes.forEach(() =>
    arrows.forEach(([from, to]) =>
      levels.set(to, Math.max(levelOf(to), levelOf(from) + 1)),
    ),
  );
  // Mermaid draws a box that nothing leads to right before the first box it leads to.
  for (const box of boxes) {
    if (arrows.some(([, to]) => to === box)) continue;
    const next = arrows
      .filter(([from]) => from === box)
      .map(([, to]) => levelOf(to));
    if (next.length) levels.set(box, Math.min(...next) - 1);
  }
  const counts: number[] = [];
  levels.forEach((level) => {
    counts[level] = (counts[level] ?? 0) + 1;
  });
  return counts;
}

/**
 * The arrangement of a diagram, apart from its texts: equal for two diagrams that a learner cannot
 * tell apart by their outline. It is worked out from the arrows, because nothing is drawn on the
 * server, so the length of the labels and the order within a level do not count.
 */
export function describeDiagramLayout(
  source: string,
  { boxes, links, ordered }: IMermaidDrawing,
): string {
  if (ordered)
    return `${boxes.length} participants, ${links.filter(({ from, to }) => from !== undefined && to !== undefined).length} messages`;

  const groups = new Set(boxes.flatMap(({ group }) => group ?? []));
  const drawnBoxes = [...boxes.keys()].filter((box) => !groups.has(box));
  /** An arrow to a group counts as an arrow to its first box. */
  const resolve = (box: number | undefined): number | undefined => {
    if (box === undefined || !groups.has(box)) return box;
    return resolve(boxes.findIndex(({ group }) => group === box));
  };
  const arrows = links.flatMap((link): Arrow[] => {
    const from = resolve(link.from);
    const to = resolve(link.to);
    return from === undefined || to === undefined ? [] : [[from, to]];
  });
  const { forward, loops } = splitLoops(boxes.length, arrows);
  // Only flowcharts name the direction in the first line. There, `direction` belongs to a group.
  const isSideways = /^\s*(?:flowchart|graph)\b/i.test(source)
    ? /^\s*\w+\s+(?:LR|RL)\b/i.test(source)
    : /^\s*direction\s+(?:LR|RL)\b/im.test(source);
  return [
    `boxes per level ${countBoxesPerLevel(drawnBoxes, forward).join('-')}`,
    isSideways ? 'drawn sideways' : 'drawn downwards',
    `${groups.size} groups`,
    `${loops} loops`,
  ].join(', ');
}

/** The options whose arrangement differs from the most common one. */
export function findLayoutOutliers(layouts: readonly string[]): number[] {
  const count = (layout: string) =>
    layouts.filter((other) => other === layout).length;
  const common = [...layouts].sort((a, b) => count(b) - count(a))[0];
  return [...layouts.keys()].filter((index) => layouts[index] !== common);
}

/**
 * Questions with an option that is arranged differently from the others. Not one of the
 * `diagramQuizGates`: those also run during generation, which would repair every such question.
 */
export async function findUnevenLayouts(
  questions: readonly DiagramQuizQuestion[],
): Promise<ArtifactGateFailure[]> {
  const failures: ArtifactGateFailure[] = [];
  for (const [questionIndex, { diagrams }] of questions.entries()) {
    const layouts: string[] = [];
    for (const diagram of diagrams) {
      const { sanitized, drawing } = await validateMermaidDiagram(diagram);
      if (drawing) layouts.push(describeDiagramLayout(sanitized, drawing));
    }
    // An option that cannot be drawn is a finding of its own.
    if (layouts.length < diagrams.length) continue;
    const outliers = findLayoutOutliers(layouts);
    if (!outliers.length) continue;
    const [diagramIndex] = outliers;
    const comparedDiagramIndex = layouts.findIndex(
      (_, index) => !outliers.includes(index),
    );
    const names = outliers.map((index) => index + 1).join(', ');
    failures.push({
      gateId: 'unevenLayout',
      severity: 'warning',
      message:
        `Question ${questionIndex + 1}, diagram ${names}: arranged differently from diagram ${comparedDiagramIndex + 1}. ` +
        `Diagram ${diagramIndex + 1} has ${layouts[diagramIndex]}. Diagram ${comparedDiagramIndex + 1} has ${layouts[comparedDiagramIndex]}`,
      path: `questions[${questionIndex}].diagrams[${diagramIndex}]`,
      repairTarget: { questionIndex, diagramIndex, comparedDiagramIndex },
    });
  }
  return failures;
}

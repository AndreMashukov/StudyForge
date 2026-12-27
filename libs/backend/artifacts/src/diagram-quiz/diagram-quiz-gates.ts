import type { DiagramQuizQuestion } from '@shared-types';
import {
  BANNED_DIAGRAM_TYPES,
  SUPPORTED_DIAGRAM_TYPES,
  enforceUniformMermaidQuizPalette,
  extractDiagramType,
  extractMermaidFillSignatures,
  findSingleQuotedBracketLabels,
  sanitizeSingleQuotedBracketLabels,
  validateMermaidDiagram,
} from '../mermaid';
import { MAX_VISIBLE_LABEL_CHARS, listCutMermaidLabels } from '../mermaid/apply-mermaid-label-tooltips';
import type {
  ArtifactAgentContext,
  ArtifactGate,
  ArtifactGateFailure,
} from '../artifact-definition';
import type { IDiagramQuizDraft } from './diagram-quiz-types';
import {
  diagramQuizAssociationSignature,
  findDecorativeOptionOutlier,
  findDuplicateReason,
  type IComparableOption,
} from './diagram-quiz-option-checks';

const MAX_NODES_HEURISTIC = 12;
const MAX_OPTION_STRUCTURE_LINE_SPREAD = 2;
const MAX_OPTION_STRUCTURE_LINE_RATIO = 1.5;

export { findSingleQuotedBracketLabels, sanitizeSingleQuotedBracketLabels };

const STYLE_DIRECTIVE = /^(?:(?:style|classDef)\s+[\w,-]+\s+[\w-]+\s*:|linkStyle\s+(?:default|\d+(?:,\d+)*)\s+[\w-]+\s*:|class\s+[\w,-]+\s+[\w-]+\s*;?$|cssClass\s+(?:"[^"]+"|[\w,-]+)\s+[\w-]+\s*;?$|%%)/i;

function countStructuralDiagramLines(diagram: string): number {
  return diagram
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !STYLE_DIRECTIVE.test(line) && !/^click\s/i.test(line))
    .length;
}

function validateSchema(draft: IDiagramQuizDraft): ArtifactGateFailure[] {
  const failures: ArtifactGateFailure[] = [];

  if (!draft.title || typeof draft.title !== 'string') {
    failures.push({
      gateId: 'schema',
      severity: 'blocker',
      message: 'Missing quiz title',
      path: 'title',
    });
  }

  if (!Array.isArray(draft.questions) || draft.questions.length === 0) {
    failures.push({
      gateId: 'schema',
      severity: 'blocker',
      message: 'Quiz must contain at least one question',
      path: 'questions',
    });
    return failures;
  }

  draft.questions.forEach((question, questionIndex) => {
    validateQuestionStructure(question, questionIndex, failures);
  });

  return failures;
}

function validateQuestionStructure(
  question: DiagramQuizQuestion,
  questionIndex: number,
  failures: ArtifactGateFailure[]
): void {
  const basePath = `questions[${questionIndex}]`;

  if (!question.question || typeof question.question !== 'string') {
    failures.push({
      gateId: 'schema',
      severity: 'blocker',
      message: `Question ${questionIndex + 1}: invalid question text`,
      path: `${basePath}.question`,
    });
  }

  if (!Array.isArray(question.diagrams) || question.diagrams.length !== 4) {
    failures.push({
      gateId: 'schema',
      severity: 'blocker',
      message: `Question ${questionIndex + 1}: diagrams must contain exactly 4 entries`,
      path: `${basePath}.diagrams`,
      repairTarget: { questionIndex },
    });
  } else {
    question.diagrams.forEach((diagram, diagramIndex) => {
      if (typeof diagram !== 'string' || diagram.trim().length === 0) {
        failures.push({
          gateId: 'schema',
          severity: 'blocker',
          message: `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: empty diagram source`,
          path: `${basePath}.diagrams[${diagramIndex}]`,
          repairTarget: { questionIndex, diagramIndex },
        });
      }
    });
  }

  if (
    !Number.isInteger(question.correctAnswer) ||
    question.correctAnswer < 0 ||
    question.correctAnswer > 3
  ) {
    failures.push({
      gateId: 'schema',
      severity: 'blocker',
      message: `Question ${questionIndex + 1}: correctAnswer must be 0-3`,
      path: `${basePath}.correctAnswer`,
      repairTarget: { questionIndex },
    });
  }
}

function validatePolicy(draft: IDiagramQuizDraft): ArtifactGateFailure[] {
  const failures: ArtifactGateFailure[] = [];

  draft.questions.forEach((question, questionIndex) => {
    question.diagrams.forEach((diagram, diagramIndex) => {
      // Deterministic rewrite: Node['Label'] → plain or double-quoted labels.
      const rewritten = sanitizeSingleQuotedBracketLabels(diagram);
      if (rewritten !== diagram) {
        question.diagrams[diagramIndex] = rewritten;
      }
      const effectiveDiagram = question.diagrams[diagramIndex];
      const diagramType = extractDiagramType(effectiveDiagram);
      const path = `questions[${questionIndex}].diagrams[${diagramIndex}]`;

      if (!diagramType) {
        failures.push({
          gateId: 'diagramPolicy',
          severity: 'blocker',
          message: `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: unknown diagram type`,
          path,
          repairTarget: { questionIndex, diagramIndex },
        });
        return;
      }

      if (BANNED_DIAGRAM_TYPES.has(diagramType)) {
        failures.push({
          gateId: 'diagramPolicy',
          severity: 'blocker',
          message: `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: banned diagram type "${diagramType}"`,
          path,
          repairTarget: { questionIndex, diagramIndex },
        });
        return;
      }

      if (!SUPPORTED_DIAGRAM_TYPES.has(diagramType)) {
        failures.push({
          gateId: 'diagramPolicy',
          severity: 'blocker',
          message: `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: unsupported diagram type "${diagramType}"`,
          path,
          repairTarget: { questionIndex, diagramIndex },
        });
      }

      const nodeCount = effectiveDiagram.split('\n').filter((line) => line.trim().length > 0).length;
      if (nodeCount > MAX_NODES_HEURISTIC + 2) {
        failures.push({
          gateId: 'diagramPolicy',
          severity: 'warning',
          message: `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: diagram may be too large (${nodeCount} lines)`,
          path,
          repairTarget: { questionIndex, diagramIndex },
        });
      }

      const singleQuotedLabels = findSingleQuotedBracketLabels(effectiveDiagram);
      if (singleQuotedLabels.length > 0) {
        const example = singleQuotedLabels[0];
        failures.push({
          gateId: 'diagramPolicy',
          severity: 'blocker',
          message:
            `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: ` +
            `Mermaid node label uses single quotes (invalid delimiter). ` +
            `Use plain brackets or double quotes — e.g. Node[Label] or Node["special=chars"], not ${example}`,
          path,
          repairTarget: { questionIndex, diagramIndex },
        });
      }
    });
  });

  return failures;
}

async function validateMermaidParse(draft: IDiagramQuizDraft): Promise<ArtifactGateFailure[]> {
  const failures: ArtifactGateFailure[] = [];

  for (let questionIndex = 0; questionIndex < draft.questions.length; questionIndex += 1) {
    const question = draft.questions[questionIndex];
    const fillSignatures = question.diagrams.map((diagram) => extractMermaidFillSignatures(diagram));
    const uniqueFillSets = new Set(fillSignatures.map((fills) => fills.join('|')));

    if (uniqueFillSets.size > 1 && fillSignatures.some((fills) => fills.length > 0)) {
      question.diagrams = question.diagrams.map((diagram) =>
        enforceUniformMermaidQuizPalette(diagram)
      );
    }

    const structureLineCounts = question.diagrams.map(countStructuralDiagramLines);
    const minLineCount = Math.min(...structureLineCounts);
    const maxLineCount = Math.max(...structureLineCounts);
    const largestDiagramIndex = structureLineCounts.indexOf(maxLineCount);
    const largestIsUnique =
      structureLineCounts.filter((lineCount) => lineCount === maxLineCount).length === 1;
    const complexitySpread = maxLineCount - minLineCount;
    const complexityRatio = minLineCount > 0 ? maxLineCount / minLineCount : Infinity;

    if (
      largestIsUnique &&
      complexitySpread > MAX_OPTION_STRUCTURE_LINE_SPREAD &&
      complexityRatio > MAX_OPTION_STRUCTURE_LINE_RATIO
    ) {
      const isCorrectOption = largestDiagramIndex === question.correctAnswer;
      failures.push({
        gateId: 'visualComplexity',
        severity: 'blocker',
        message: isCorrectOption
          ? `Question ${questionIndex + 1}: correct answer diagram is visibly more detailed than distractors`
          : `Question ${questionIndex + 1}, diagram ${largestDiagramIndex + 1}: answer option is visibly more detailed than the others`,
        path: `questions[${questionIndex}].diagrams[${largestDiagramIndex}]`,
        repairTarget: { questionIndex, diagramIndex: largestDiagramIndex },
      });
    }

    const options = new Map<number, IComparableOption>();
    for (let diagramIndex = 0; diagramIndex < question.diagrams.length; diagramIndex += 1) {
      const diagram = question.diagrams[diagramIndex];
      const result = await validateMermaidDiagram(diagram);
      if (!result.ok) {
        failures.push({
          gateId: 'mermaidParse',
          severity: 'blocker',
          message: `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: ${result.error || 'Mermaid parse failed'}`,
          path: `questions[${questionIndex}].diagrams[${diagramIndex}]`,
          repairTarget: { questionIndex, diagramIndex },
        });
        continue;
      }
      question.diagrams[diagramIndex] = result.sanitized;
      options.set(diagramIndex, {
        source: result.sanitized.split('\n')
          .map((line) => line.trim())
          .filter((line) => line && !STYLE_DIRECTIVE.test(line))
          .join('\n'),
        drawing: result.drawing,
        association: diagramQuizAssociationSignature(
          question.question, result.sanitized, (line) => STYLE_DIRECTIVE.test(line),
        ),
      });
    }

    const addOptionFailure = (
      gateId: 'duplicateOptions' | 'cutLabels',
      diagramIndex: number,
      comparedDiagramIndex: number,
      reason: string,
    ) =>
      failures.push({
        gateId,
        severity: 'blocker',
        message: `Question ${questionIndex + 1}, diagram ${diagramIndex + 1}: ${reason}`,
        path: `questions[${questionIndex}].diagrams[${diagramIndex}]`,
        repairTarget: { questionIndex, diagramIndex, comparedDiagramIndex },
      });

    // Start with the correct option, so that the wrong option of a pair is reported.
    const compared: [number, IComparableOption][] = [];
    for (const [diagramIndex, option] of [...options].sort(
      ([first], [second]) =>
        Number(second === question.correctAnswer) - Number(first === question.correctAnswer),
    )) {
      for (const [comparedDiagramIndex, other] of compared) {
        const reason = findDuplicateReason(option, other, `diagram ${comparedDiagramIndex + 1}`);
        if (!reason) continue;
        addOptionFailure('duplicateOptions', diagramIndex, comparedDiagramIndex, reason);
        break;
      }
      compared.push([diagramIndex, option]);
    }

    const cutLabels = question.diagrams.map((diagram) => [...new Set(listCutMermaidLabels(diagram))]);
    cutLabels.forEach((labels, diagramIndex) => {
      const distinctive = labels.filter((label) => cutLabels.some((others) => !others.includes(label)));
      if (!distinctive.length) return;
      addOptionFailure(
        'cutLabels',
        diagramIndex,
        cutLabels.findIndex((others) => distinctive.some((label) => !others.includes(label))),
        `labels that tell the options apart are cut on screen. Shorten them to at most ${MAX_VISIBLE_LABEL_CHARS} characters, including spaces: ${distinctive.map((label) => JSON.stringify(label)).join(', ')}`,
      );
    });

    const outlier = findDecorativeOptionOutlier(question.diagrams);
    if (outlier >= 0) {
      failures.push({
        gateId: 'visualComplexity',
        severity: 'blocker',
        message: `Question ${questionIndex + 1}, diagram ${outlier + 1}: this option differs in decorative icon count or answer-status symbols. Match icon use or omit it across all options.`,
        path: `questions[${questionIndex}].diagrams[${outlier}]`,
        repairTarget: {
          questionIndex,
          diagramIndex: outlier,
          comparedDiagramIndex: outlier === 0 ? 1 : 0,
        },
      });
    }
  }

  return failures;
}

function validateAnswerDistribution(draft: IDiagramQuizDraft): ArtifactGateFailure[] {
  const failures: ArtifactGateFailure[] = [];
  const answers = draft.questions.map((question) => question.correctAnswer);
  const uniqueAnswers = new Set(answers);

  if (draft.questions.length >= 4 && uniqueAnswers.size === 1) {
    failures.push({
      gateId: 'answerDistribution',
      severity: 'warning',
      message: 'All correct answers share the same option index; distractor distribution may be weak',
      path: 'questions[].correctAnswer',
    });
  }

  return failures;
}

export const diagramQuizSchemaGate: ArtifactGate<IDiagramQuizDraft> = {
  id: 'schema',
  run: async (draft) => validateSchema(draft),
};

export const diagramQuizPolicyGate: ArtifactGate<IDiagramQuizDraft> = {
  id: 'diagramPolicy',
  run: async (draft) => validatePolicy(draft),
};

export const diagramQuizMermaidGate: ArtifactGate<IDiagramQuizDraft> = {
  id: 'mermaidParse',
  run: async (draft) => validateMermaidParse(draft),
};

export const diagramQuizAnswerDistributionGate: ArtifactGate<IDiagramQuizDraft> = {
  id: 'answerDistribution',
  run: async (draft) => validateAnswerDistribution(draft),
};

export const diagramQuizGates: ArtifactGate<IDiagramQuizDraft>[] = [
  diagramQuizSchemaGate,
  diagramQuizPolicyGate,
  diagramQuizMermaidGate,
  diagramQuizAnswerDistributionGate,
];

export function getFirstRepairTarget(
  failures: ArtifactGateFailure[]
): { questionIndex: number; diagramIndex: number } | null {
  for (const failure of failures) {
    if (failure.severity !== 'blocker' || !failure.repairTarget) {
      continue;
    }
    if (typeof failure.repairTarget.questionIndex === 'number') {
      return {
        questionIndex: failure.repairTarget.questionIndex,
        diagramIndex: failure.repairTarget.diagramIndex ?? 0,
      };
    }
  }
  return null;
}

export function trackDiagramQuizArtifactDetails(
  diagnostics: import('@shared-types').IArtifactAgentDiagnostics,
  details: {
    diagramsFixed?: number;
    autoRepairFailures?: Array<{
      questionIndex: number;
      diagramIndex: number;
      lastError: string;
    }>;
  }
): void {
  const merged: Record<string, unknown> = { ...(diagnostics.artifactDetails || {}) };
  if (details.diagramsFixed !== undefined) {
    merged.diagramsFixed = details.diagramsFixed;
  }
  if (details.autoRepairFailures !== undefined) {
    merged.autoRepairFailures = details.autoRepairFailures;
  }
  diagnostics.artifactDetails = merged;
}

export type { ArtifactAgentContext };

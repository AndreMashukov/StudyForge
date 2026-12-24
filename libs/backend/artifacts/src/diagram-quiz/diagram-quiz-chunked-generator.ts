import { logger } from 'firebase-functions/v2';
import type { ScrapedContent } from '@shared-types';
import { stripMermaidClickDirectives } from '../mermaid/apply-mermaid-label-tooltips';
import { DiagramQuizPromptBuilder } from '@study-forge/backend-llm/llm/prompt-builder';
import {
  generateDiagramQuizDirect,
  shuffleDiagramQuizResponseOptions,
  type DiagramQuizGenerationResponse,
} from '@study-forge/backend-llm/llm';
import { generateExternalProviderText, resolveTextRoute } from '@study-forge/backend-llm/llm/llm-text-runner';
import type { TextRouteContext } from '@study-forge/backend-llm/llm/llm-text-runner';
import {
  DEFAULT_DIAGRAM_QUIZ_QUESTION_COUNT,
  DIAGRAM_BATCH_CONCURRENCY,
  DiagramQuizResponseError,
  assertFourStringTuple,
  buildDiagramQuestionBatches,
  mergeQuestionPlansWithDiagramBatches,
  mapWithConcurrency,
  parseDiagramQuizDiagramBatchResponse,
  parseDiagramQuizQuestionPlanResponse,
  type IDiagramQuizDiagramBatchResponse,
  type IDiagramQuizQuestionPlan,
  type IDiagramQuizQuestionPlanResponse,
} from './diagram-quiz-chunked-types';

function toBatchQuestion(plan: IDiagramQuizQuestionPlan, index: number) {
  return {
    index,
    question: plan.question,
    correctAnswer: plan.correctAnswer,
    optionPlans: assertFourStringTuple(plan.optionPlans, `Question ${index} optionPlans`),
  };
}

// Thinking models (e.g. Together MiniMax-M3) spend a large share of max_tokens on
// reasoning before emitting JSON. Flow presets (diagramQuiz.plan / .batch) own the
// raised budgets; admin can override them without a redeploy.

/**
 * Generate a diagram quiz. The model puts each correct diagram first; diagrams
 * are shuffled here so the answer key moves with the diagram it names.
 *
 * External providers use two phases: 1) compact question plans, 2) Mermaid
 * diagrams in small parallel batches. Gemini direct routing keeps the one-shot
 * generator.
 */
export async function generateDiagramQuizChunked(
  userId: string,
  content: ScrapedContent,
  additionalPrompt?: string
): Promise<DiagramQuizGenerationResponse> {
  const generated = await generateUnshuffledDiagramQuiz(userId, content, additionalPrompt);
  return shuffleDiagramQuizResponseOptions({
    ...generated,
    questions: generated.questions.map((question) => ({
      ...question,
      diagrams: question.diagrams.map(stripMermaidClickDirectives),
    })),
  });
}

async function generateUnshuffledDiagramQuiz(
  userId: string,
  content: ScrapedContent,
  additionalPrompt: string | undefined
): Promise<DiagramQuizGenerationResponse> {
  const ctx = await resolveTextRoute(userId, 'diagramQuiz', 'diagramQuiz');
  if (!ctx.usesExternalProvider) {
    return generateDiagramQuizDirect(
      content,
      additionalPrompt,
      ctx.resolution.route.model,
    );
  }

  const questionCount = DEFAULT_DIAGRAM_QUIZ_QUESTION_COUNT;

  logger.info('Generating diagram quiz question plans', {
    providerType: ctx.resolution.route.providerType,
    model: ctx.resolution.route.model,
    questionCount,
  });

  const planResponse = await generateQuestionPlanWithRetry({
    ctx,
    content,
    additionalPrompt,
    questionCount,
  });
  if (planResponse.questions.length < 1) {
    throw new Error('Diagram quiz question planning returned no questions');
  }

  const batches = buildDiagramQuestionBatches(planResponse.questions.length);
  logger.info('Generating diagram quiz Mermaid batches', {
    questionCount: planResponse.questions.length,
    batchCount: batches.length,
    batches,
    concurrency: DIAGRAM_BATCH_CONCURRENCY,
  });

  const batchResponses = await mapWithConcurrency(
    batches,
    DIAGRAM_BATCH_CONCURRENCY,
    async (questionIndexes, batchOrder) =>
      generateDiagramBatchWithRetry({
        ctx,
        content,
        planResponse,
        questionIndexes,
        batchOrder,
      })
  );

  return mergeQuestionPlansWithDiagramBatches(planResponse, batchResponses);
}

interface IQuestionPlanParams {
  ctx: TextRouteContext;
  content: ScrapedContent;
  additionalPrompt: string | undefined;
  questionCount: number;
}

/**
 * Plan the questions, and plan them once more if the answer cannot be used.
 * Provider errors go straight to the caller: the generation job already retries
 * the temporary ones.
 */
async function generateQuestionPlanWithRetry(
  params: IQuestionPlanParams
): Promise<IDiagramQuizQuestionPlanResponse> {
  try {
    return await generateQuestionPlan({ ...params, strict: false });
  } catch (firstError) {
    if (!(firstError instanceof DiagramQuizResponseError)) {
      throw firstError;
    }
    logger.warn('Diagram quiz question plan failed; retrying with strict prompt', {
      providerType: params.ctx.resolution.route.providerType,
      model: params.ctx.resolution.route.model,
    });
    return generateQuestionPlan({ ...params, strict: true });
  }
}

async function generateQuestionPlan(
  params: IQuestionPlanParams & { strict: boolean }
): Promise<IDiagramQuizQuestionPlanResponse> {
  const { ctx, content, additionalPrompt, questionCount, strict } = params;

  const prompt = DiagramQuizPromptBuilder.buildDiagramQuizQuestionPlanPrompt(
    content,
    additionalPrompt,
    questionCount,
    strict
  );

  const text = await generateExternalProviderText(
    ctx,
    prompt,
    {
      model: ctx.resolution.route.model,
      ...(strict ? { temperature: 0.2 } : {}),
    },
    strict
      ? 'Diagram quiz question plans retry via external provider'
      : 'Diagram quiz question plans generated via external provider',
    { profile: 'structuredArtifact', flow: 'diagramQuiz.plan' },
  );

  return parseDiagramQuizQuestionPlanResponse(text);
}

async function generateDiagramBatchWithRetry(params: {
  ctx: TextRouteContext;
  content: ScrapedContent;
  planResponse: IDiagramQuizQuestionPlanResponse;
  questionIndexes: number[];
  batchOrder: number;
}): Promise<IDiagramQuizDiagramBatchResponse> {
  try {
    return await generateDiagramBatch({ ...params, strict: false });
  } catch (firstError) {
    logger.warn('Diagram quiz batch failed; retrying with strict prompt', {
      batchOrder: params.batchOrder,
      questionIndexes: params.questionIndexes,
      error: firstError instanceof Error ? firstError.message : String(firstError),
    });
    return generateDiagramBatch({ ...params, strict: true });
  }
}

async function generateDiagramBatch(params: {
  ctx: TextRouteContext;
  content: ScrapedContent;
  planResponse: IDiagramQuizQuestionPlanResponse;
  questionIndexes: number[];
  batchOrder: number;
  strict: boolean;
}): Promise<IDiagramQuizDiagramBatchResponse> {
  const { ctx, content, planResponse, questionIndexes, batchOrder, strict } = params;
  const questions = questionIndexes.map((index) => {
    const plan = planResponse.questions[index];
    if (!plan) {
      throw new Error(`Question plan missing for index ${index}`);
    }
    return toBatchQuestion(plan, index);
  });

  const prompt = DiagramQuizPromptBuilder.buildDiagramQuizDiagramBatchPrompt({
    content,
    title: planResponse.title,
    questions,
    strict,
  });

  const text = await generateExternalProviderText(
    ctx,
    prompt,
    {
      model: ctx.resolution.route.model,
      ...(strict ? { temperature: 0.2 } : {}),
    },
    strict
      ? 'Diagram quiz diagram batch retry via external provider'
      : 'Diagram quiz diagram batch via external provider',
    { profile: 'structuredArtifact', flow: 'diagramQuiz.batch' },
  );

  const parsed = parseDiagramQuizDiagramBatchResponse(text);
  for (const index of questionIndexes) {
    if (!parsed.questions.some((item) => item.index === index)) {
      throw new Error(`Diagram batch ${batchOrder} missing question index ${index}`);
    }
  }

  return parsed;
}

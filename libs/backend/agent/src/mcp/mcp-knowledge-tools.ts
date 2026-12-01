import { HttpsError } from 'firebase-functions/v2/https';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import type { ExternalAuthResult } from '@study-forge/backend-core/lib/api-key-auth';
import { AgentKnowledgeIndexService } from '../knowledge/agent-knowledge-index-service';
import { createQuizStatisticsToolDefinitions } from '../tools/quiz-statistics-tools';
import { enforceExternalDualGenerationRateLimit } from '@study-forge/backend-generation/generation-rate-limit';
import {
  assertDirectoryExists,
  mcpId,
  readOnly,
  runTool,
  studyForgeUrl,
} from './mcp-tool-result';

const sourceRoutes = new Map([
  ['directory', 'directory'],
  ['document', 'document'],
  ['quiz', 'quiz'],
  ['rule', 'rules/editor'],
  ['flashcardSet', 'flashcards'],
  ['slideDeck', 'slides'],
  ['diagramQuiz', 'diagram-quiz'],
  ['sequenceQuiz', 'sequence-quiz'],
]);
const quizTypes = ['quiz', 'diagramQuiz', 'sequenceQuiz', 'all'] as const;
const quizStatisticsInput = {
  quizType: z.enum(quizTypes).optional(),
  timeRange: z
    .enum(['yesterday', 'today', '7d', '30d', '90d', 'all'])
    .optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  clientLocalDate: z.iso.date().optional(),
};

export function registerMcpKnowledgeTools(
  server: McpServer,
  { userId, limiterKey }: ExternalAuthResult,
) {
  server.registerTool(
    'search_knowledge',
    {
      description: 'Search indexed knowledge in your StudyForge library.',
      inputSchema: {
        query: z.string().trim().min(1).max(5000),
        directoryId: mcpId.optional(),
      },
      annotations: readOnly,
    },
    ({ query, directoryId }) =>
      runTool('search_knowledge', async () => {
        await assertDirectoryExists(userId, directoryId);
        await enforceExternalDualGenerationRateLimit(
          userId,
          limiterKey,
          'agentKnowledgeEmbedding',
        );
        const matches = await AgentKnowledgeIndexService.searchKnowledge({
          userId,
          query,
          directoryIds: directoryId ? [directoryId] : undefined,
        });
        return {
          matches: matches.map((match) => {
            const route =
              match.sourceType && sourceRoutes.get(match.sourceType);
            return {
              ...match,
              url:
                route && match.sourceId
                  ? studyForgeUrl(
                      `${route}/${encodeURIComponent(match.sourceId)}`,
                    )
                  : undefined,
            };
          }),
        };
      }),
  );

  async function readStatistics(
    name: string,
    {
      clientLocalDate,
      ...args
    }: z.output<z.ZodObject<typeof quizStatisticsInput>> & { quizId?: string },
  ) {
    if (args.startDate && args.endDate && args.startDate > args.endDate) {
      throw new HttpsError(
        'invalid-argument',
        'startDate must not be later than endDate.',
      );
    }
    if (args.quizId && (!args.quizType || args.quizType === 'all')) {
      throw new HttpsError(
        'invalid-argument',
        'Pass a specific quizType with quizId.',
      );
    }
    const tool = createQuizStatisticsToolDefinitions({
      userId,
      scope: 'workspace',
      directoryIds: [],
      clientLocalDate,
    }).find((tool) => tool.name === name);
    if (!tool) throw new Error('Statistics tool unavailable.');
    return { statistics: await tool.execute(args) };
  }

  server.registerTool(
    'get_quiz_statistics',
    {
      description: 'Get study quiz accuracy and performance over a date range.',
      inputSchema: quizStatisticsInput,
      annotations: readOnly,
    },
    (input) =>
      runTool('get_quiz_statistics', () =>
        readStatistics('get_quiz_statistics', input),
      ),
  );

  server.registerTool(
    'get_quiz_answer_details',
    {
      description:
        'Get recent wrong answers or detailed attempts for one quiz. Include quizType when selecting a quiz.',
      inputSchema: { ...quizStatisticsInput, quizId: mcpId.optional() },
      annotations: readOnly,
    },
    (input) =>
      runTool('get_quiz_answer_details', () =>
        readStatistics('get_quiz_answer_details', input),
      ),
  );
}

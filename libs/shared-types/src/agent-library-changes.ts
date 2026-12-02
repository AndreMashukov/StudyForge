import { z } from 'zod';
import { agentReferencedItemTypeSchema } from './agent';
import { agentClientIdSchema } from './agent-turn';

export const agentLibraryChangeStatusSchema = z.enum([
  'pending',
  'applying',
  'completed',
  'stale',
  'failed',
]);

export const agentLibraryChangeEntrySchema = z.object({
  operation: z.enum(['create', 'move', 'delete']),
  itemType: agentReferencedItemTypeSchema,
  id: z.string(),
  title: z.string(),
  from: z.string().optional(),
  to: z.string().optional(),
});

export const agentLibraryProposalSchema = z.object({
  entries: z.array(agentLibraryChangeEntrySchema),
  status: agentLibraryChangeStatusSchema,
  expiresAt: z.string(),
  completedCount: z.number().int().nonnegative(),
  error: z.string().optional(),
});

export const approveAgentLibraryChangesRequestSchema = z.object({
  threadId: agentClientIdSchema,
  proposalId: agentClientIdSchema,
});

export const approveAgentLibraryChangesResponseSchema = z.object({
  success: z.literal(true),
});

export type AgentLibraryProposal = z.infer<typeof agentLibraryProposalSchema>;
export type ApproveAgentLibraryChangesRequest = z.infer<
  typeof approveAgentLibraryChangesRequestSchema
>;
export type ApproveAgentLibraryChangesResponse = z.infer<
  typeof approveAgentLibraryChangesResponseSchema
>;

export const AGENT_LIBRARY_ITEM_LABELS = {
  directory: 'Folder',
  document: 'Document',
  quiz: 'Quiz',
  flashcard: 'Flashcard set',
  slideDeck: 'Slide deck',
  diagramQuiz: 'Diagram quiz',
  sequenceQuiz: 'Sequence quiz',
  matchQuiz: 'Match quiz',
} satisfies Record<z.infer<typeof agentReferencedItemTypeSchema>, string>;

export function formatAgentLibraryChange(
  entry: z.infer<typeof agentLibraryChangeEntrySchema>,
): string {
  const label = `${entry.title} · ${AGENT_LIBRARY_ITEM_LABELS[entry.itemType]}`;
  if (entry.operation === 'move')
    return `${label} · ${entry.from} → ${entry.to}`;
  return `${label} · ${entry.from ?? entry.to ?? '/'}`;
}

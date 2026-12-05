import { z } from 'zod';
import { agentReferencedItemTypeSchema } from '@shared-types';
import type { AgentToolDefinition } from '../tools/create-agent-tools';
import { findLibraryDocuments } from './library-change-firestore';
import {
  libraryChangeRequestSchema,
  type LibraryChangeRequest,
  type LibraryPlan,
} from './library-change-plan';
import { prepareLibraryProposal } from './library-change-service';

export interface ILibraryChangeToolState {
  previewOnly?: boolean;
  proposalId: string;
  threadId: string;
  request?: LibraryChangeRequest;
  plan?: LibraryPlan;
}

export function createLibraryChangeTools(
  userId: string,
  state: ILibraryChangeToolState,
): AgentToolDefinition[] {
  return [
    {
      name: 'find_library_documents',
      description:
        'Find document candidates across the workspace by topic in titles, descriptions and indexed text. Review matches for substantial relevance. Returns incomplete when the indexed coverage or result count is limited.',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          relatedTerms: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Distinctive names or terminology that strongly suggest the topic',
          },
        },
        required: ['topic'],
      },
      execute: async (args) => {
        const input = z
          .object({
            topic: z.string().trim().min(1).max(200),
            relatedTerms: z
              .array(z.string().trim().min(1).max(80))
              .max(10)
              .default([]),
          })
          .parse(args);
        return findLibraryDocuments(userId, input.topic, input.relatedTerms);
      },
    },
    {
      name: 'propose_library_changes',
      description:
        'Preview one complete plan for creating destination folders, moving existing folders/documents/artifacts in place, and permanently deleting explicitly requested items. Use actual IDs from tools. The user approves with the Apply changes button. This tool makes no library changes.',
      parameters: {
        type: 'object',
        properties: {
          includeLinkedArtifacts: {
            type: 'boolean',
            description:
              'Set true when moving documents with their artifacts. Includes artifacts linked by any source ID; the preview lists each move.',
          },
          folders: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: {
                  type: 'string',
                  description:
                    'Unique name for referencing this proposed folder in moves',
                },
                name: { type: 'string' },
                parentId: {
                  type: 'string',
                  description: 'Existing folder ID, or root for the top level',
                },
              },
              required: ['key', 'name', 'parentId'],
            },
          },
          moves: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                itemType: {
                  type: 'string',
                  enum: agentReferencedItemTypeSchema.options,
                },
                id: { type: 'string' },
                destinationId: {
                  type: 'string',
                  description:
                    'Existing folder ID. Use root for the top level when moving a folder',
                },
                newFolderKey: {
                  type: 'string',
                  description:
                    'Use in place of destinationId for a proposed folder',
                },
              },
              required: ['itemType', 'id'],
            },
          },
          deletes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                itemType: {
                  type: 'string',
                  enum: agentReferencedItemTypeSchema.options,
                },
                id: { type: 'string' },
              },
              required: ['itemType', 'id'],
            },
          },
        },
      },
      execute: async (args) => {
        if (state.request)
          return {
            proposed: true,
            message: 'The complete plan is already awaiting review.',
          };
        const request = libraryChangeRequestSchema.parse(args);
        const plan = await prepareLibraryProposal(
          userId,
          state.threadId,
          state.proposalId,
          request,
        );
        state.request = request;
        state.plan = plan;
        return { proposed: true, request, totalChanges: plan.steps.length };
      },
    },
  ];
}

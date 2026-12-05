import { logger } from 'firebase-functions/v2';
import { HttpsError } from 'firebase-functions/v2/https';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v4';
import { DocumentNotFoundError } from '@study-forge/backend-documents/document-crud';
import { CursorPaginationError } from '@study-forge/backend-core/lib/cursor-pagination';
import { RateLimitError } from '@study-forge/backend-core/services/api-rate-limit';
import { UsageLimitError } from '@study-forge/backend-core/services/usage-limit-error';
import { directoryService } from '@study-forge/backend-directories/directory';

export const mcpId = z
  .string()
  .min(1)
  .max(1500)
  .regex(/^(?!\.{1,2}$)[^/]+$/u);
export const readOnly = { readOnlyHint: true, openWorldHint: false };

export const writeTool = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

export function studyForgeUrl(path: string): string {
  const projectId =
    process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT;
  const origin =
    process.env.FUNCTIONS_EMULATOR === 'true'
      ? 'http://localhost:4200'
      : `https://${projectId}.web.app`;
  return `${origin}/${path}`;
}

function result(
  data: Record<string, unknown>,
  isError = false,
): CallToolResult {
  return {
    structuredContent: data,
    content: [{ type: 'text', text: JSON.stringify(data) }],
    ...(isError ? { isError: true } : {}),
  };
}

export async function runTool(
  tool: string,
  run: () => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  try {
    return result(await run());
  } catch (error) {
    if (error instanceof RateLimitError) {
      return result(
        {
          code: 'RATE_LIMITED',
          message: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
        },
        true,
      );
    }
    if (error instanceof UsageLimitError) {
      return result(
        { code: error.code, message: error.message, details: error.details },
        true,
      );
    }
    if (error instanceof DocumentNotFoundError) {
      return result(
        { code: 'not-found', message: 'Document not found.' },
        true,
      );
    }
    if (error instanceof CursorPaginationError) {
      return result({ code: 'invalid-argument', message: error.message }, true);
    }
    if (error instanceof HttpsError) {
      return result({ code: error.code, message: error.message }, true);
    }
    logger.error('StudyForge MCP tool failed', { tool });
    return result(
      {
        code: 'internal',
        message:
          'StudyForge could not complete the request. Retry with the same inputs.',
      },
      true,
    );
  }
}

export async function assertDirectoryExists(
  userId: string,
  directoryId: string | undefined,
): Promise<void> {
  if (
    directoryId &&
    !(await directoryService.getDirectory(userId, directoryId))
  ) {
    throw new HttpsError('not-found', 'Directory not found.');
  }
}

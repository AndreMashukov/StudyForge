import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@study-forge/backend-llm/llm', () => ({
  callToolChatCompletions: vi.fn(),
  LlmGenerationRouteResolver: { resolve: vi.fn() },
}));

import {
  callToolChatCompletions,
  LlmGenerationRouteResolver,
} from '@study-forge/backend-llm/llm';
import { createAgentToolSession } from '../tools/agent-tool-session';
import { DirectoryCreationQuestionRequired } from '../tools/directory-creation-question';
import { AgentChatRunner } from './agent-chat-runner';
import { AgentRequestAbortedError } from './agent-request-abort';

describe('AgentChatRunner tool budget', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(LlmGenerationRouteResolver.resolve).mockResolvedValue({
      providerApiKey: 'test',
      route: {
        connectionId: 'test',
        providerType: 'openrouter',
        model: 'test',
        fallbackUsed: false,
      },
      userGroupId: 'test',
      llmSetupId: 'test',
      kind: 'agentExecutor',
      workflow: 'agentic',
      modality: 'text',
    });
  });

  it('summarizes the final tool results without allowing another tool round', async () => {
    vi.mocked(callToolChatCompletions)
      .mockResolvedValueOnce({
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'read',
            type: 'function',
            function: { name: 'get_document_content', arguments: '{}' },
          },
        ],
      })
      .mockResolvedValueOnce({
        role: 'assistant',
        content:
          'Reference uses [Chinese] (Pinyin, English). Next: queue the correction.',
      });
    const result = await AgentChatRunner.run({
      userId: 'user',
      systemPrompt: 'Compare then regenerate',
      userMessage: 'Regenerate 93',
      history: [],
      maxToolRounds: 1,
      emitDeltas: false,
      toolSession: createAgentToolSession([
        {
          name: 'get_document_content',
          description: 'Read',
          parameters: {},
          execute: async () => ({
            id: '92',
            content: '[了解] (liǎo jiě, understand)',
          }),
        },
      ]),
    });
    expect(callToolChatCompletions).toHaveBeenCalledTimes(2);
    expect(vi.mocked(callToolChatCompletions).mock.calls[1][0]).toMatchObject({
      tools: [],
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: 'tool',
          content: JSON.stringify({
            id: '92',
            content: '[了解] (liǎo jiě, understand)',
          }),
        }),
      ]),
    });
    expect(result.text).toContain('Next: queue the correction');
    expect(result.toolOutcomes).toHaveLength(1);
  });

  it('keeps tool outcomes when the summary call fails', async () => {
    vi.mocked(callToolChatCompletions)
      .mockResolvedValueOnce({
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'read',
            type: 'function',
            function: { name: 'get_document_content', arguments: '{}' },
          },
        ],
      })
      .mockRejectedValueOnce(new Error('503'));
    const result = await AgentChatRunner.run({
      userId: 'user',
      systemPrompt: 'Read',
      userMessage: 'Read',
      history: [],
      maxToolRounds: 1,
      emitDeltas: false,
      toolSession: createAgentToolSession([
        {
          name: 'get_document_content',
          description: 'Read',
          parameters: {},
          execute: async () => ({ id: '92' }),
        },
      ]),
    });
    expect(result.toolOutcomes).toHaveLength(1);
    expect(result.text.length).toBeGreaterThan(0);
  });

  it('stops pending document calls in the batch when root needs a destination choice', async () => {
    const required = new DirectoryCreationQuestionRequired('Course', '/Part3');
    const createDocument = vi.fn();
    vi.mocked(callToolChatCompletions).mockResolvedValueOnce({
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'directory',
          type: 'function',
          function: {
            name: 'create_directory',
            arguments: '{"name":"Course","parentId":"root"}',
          },
        },
        ...['modules-1-2', 'modules-3-4'].map((id) => ({
          id,
          type: 'function' as const,
          function: { name: 'create_document', arguments: '{}' },
        })),
      ],
    });

    const result = await AgentChatRunner.run({
      userId: 'user',
      systemPrompt: 'Create the course',
      userMessage: 'Create a course in a separate directory with two docs',
      history: [],
      emitDeltas: false,
      toolSession: createAgentToolSession([
        {
          name: 'create_directory',
          description: 'Create a directory',
          parameters: {},
          execute: async () => {
            throw required;
          },
        },
        {
          name: 'create_document',
          description: 'Create a document',
          parameters: {},
          execute: createDocument,
        },
      ]),
    });

    expect(result).toMatchObject({
      question: required.question,
      toolOutcomes: [],
    });
    expect(createDocument).not.toHaveBeenCalled();
    expect(callToolChatCompletions).toHaveBeenCalledTimes(1);
  });

  it('honors cancellation before making the summary call', async () => {
    const controller = new AbortController();
    vi.mocked(callToolChatCompletions).mockResolvedValueOnce({
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'read',
          type: 'function',
          function: { name: 'get_document_content', arguments: '{}' },
        },
      ],
    });
    await expect(
      AgentChatRunner.run({
        userId: 'user',
        systemPrompt: 'Read',
        userMessage: 'Read',
        history: [],
        maxToolRounds: 1,
        emitDeltas: false,
        signal: controller.signal,
        toolSession: createAgentToolSession([
          {
            name: 'get_document_content',
            description: 'Read',
            parameters: {},
            execute: async () => {
              controller.abort('cancel');
              return {};
            },
          },
        ]),
      }),
    ).rejects.toBeInstanceOf(AgentRequestAbortedError);
    expect(callToolChatCompletions).toHaveBeenCalledTimes(1);
  });
});

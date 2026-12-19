import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const traceable = vi.hoisted(() => vi.fn((fn: unknown) => fn));
vi.mock('langsmith/traceable', () => ({ traceable }));

import {
  applyLangSmithProcessDefaults,
  flushLangSmithTraces,
  isLangSmithTracingEnabled,
  redactTraceInputs,
  withLangSmithTrace,
} from './langsmith-tracing';

describe('isLangSmithTracingEnabled', () => {
  const originalTracing = process.env.LANGSMITH_TRACING;
  const originalApiKey = process.env.LANGSMITH_API_KEY;

  afterEach(() => {
    if (originalTracing === undefined) {
      delete process.env.LANGSMITH_TRACING;
    } else {
      process.env.LANGSMITH_TRACING = originalTracing;
    }
    if (originalApiKey === undefined) {
      delete process.env.LANGSMITH_API_KEY;
    } else {
      process.env.LANGSMITH_API_KEY = originalApiKey;
    }
  });

  it('is false when tracing is not enabled', () => {
    delete process.env.LANGSMITH_TRACING;
    process.env.LANGSMITH_API_KEY = 'test-key';
    expect(isLangSmithTracingEnabled()).toBe(false);
  });

  it('is false when the API key is missing', () => {
    process.env.LANGSMITH_TRACING = 'true';
    delete process.env.LANGSMITH_API_KEY;
    expect(isLangSmithTracingEnabled()).toBe(false);
  });

  it('is true when tracing and the API key are set', () => {
    process.env.LANGSMITH_TRACING = 'true';
    process.env.LANGSMITH_API_KEY = 'test-key';
    expect(isLangSmithTracingEnabled()).toBe(true);
  });

  it('enables tracing when an API key is present and tracing is unset', () => {
    delete process.env.LANGSMITH_TRACING;
    process.env.LANGSMITH_API_KEY = 'test-key';
    applyLangSmithProcessDefaults();
    expect(isLangSmithTracingEnabled()).toBe(true);
  });

  it('resolves flush when tracing is disabled', async () => {
    delete process.env.LANGSMITH_TRACING;
    delete process.env.LANGSMITH_API_KEY;
    await expect(flushLangSmithTraces()).resolves.toBeUndefined();
  });
});

describe('redactTraceInputs', () => {
  it('drops recordings but keeps the rest of a model request', () => {
    const redacted = redactTraceInputs({
      args: [
        { apiKey: 'secret-key' },
        {
          model: 'gemini-3.5-flash-lite',
          contents: [
            {
              role: 'user',
              parts: [
                { text: 'Question: What is a cell?' },
                { inlineData: { mimeType: 'audio/webm', data: 'VOICE' } },
                { inlineData: { mimeType: 'image/png', data: 'PIXELS' } },
              ],
            },
          ],
        },
      ],
    });

    expect(redacted).toEqual({
      args: [
        { apiKey: '[redacted]' },
        {
          model: 'gemini-3.5-flash-lite',
          contents: [
            {
              role: 'user',
              parts: [
                { text: 'Question: What is a cell?' },
                {
                  inlineData: {
                    mimeType: 'audio/webm',
                    data: '[audio omitted]',
                  },
                },
                { inlineData: { mimeType: 'image/png', data: 'PIXELS' } },
              ],
            },
          ],
        },
      ],
    });
  });
});

describe('withLangSmithTrace', () => {
  beforeEach(() => traceable.mockClear());

  it('leaves the result out of the trace only when asked to', () => {
    const run = async () => ({ text: 'um lipids' });
    withLangSmithTrace(run, { name: 'kept' });
    withLangSmithTrace(run, { name: 'omitted', omitOutput: true });

    const [[, kept], [, omitted]]: unknown[][] = traceable.mock.calls;
    expect(kept).not.toHaveProperty('processOutputs');
    expect(omitted).toMatchObject({ processOutputs: expect.any(Function) });
    expect(
      JSON.stringify(
        typeof omitted === 'object' &&
          omitted !== null &&
          'processOutputs' in omitted &&
          typeof omitted.processOutputs === 'function'
          ? omitted.processOutputs({ text: 'um lipids' })
          : null,
      ),
    ).toBe('{"output":"[output omitted]"}');
  });
});

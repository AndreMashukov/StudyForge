import 'server-only';

import type {
  GenerationKind,
  IGenerationRoute,
  ILlmChatRequestConfig,
  ILlmGenerationRuntimeSettings,
  LlmGenerationFlowId,
  LlmProviderKind,
} from '@shared-types';
import {
  buildMiniMaxChatBody,
  buildMiniMaxImageBody,
  buildOpenRouterChatBody,
  buildOpenRouterImageBody,
  buildTogetherChatBody,
  buildTogetherImageBody,
  buildToolChatBody,
  DEFAULT_DOCUMENT_NARRATION_VOICE,
  DEFAULT_LLM_GENERATION_SETTINGS,
  resolveGeminiThinkingBudget,
  resolveLlmGenerationFlowRuntimeSettings,
  resolveLlmGenerationProfile,
  topPInsideTogetherErrorRange,
} from '@shared-types';
import {
  DEFAULT_MINIMAX_BASE_URL,
  DEFAULT_MINIMAX_IMAGE_URL,
  DEFAULT_OPENROUTER_BASE_URL,
  DEFAULT_TOGETHER_BASE_URL,
  type IProviderCallTarget,
} from './model-settings';

/**
 * Small real requests that check a generation route end to end: the same
 * endpoint, request shape and generation settings as production, with a tiny
 * prompt. Listing a provider's models does not catch a model that the account
 * blocks or that refuses a parameter we always send.
 */

/** Kept under the API route's `maxDuration`. */
export const ROUTE_PROBE_TIMEOUT_MS = 50_000;

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const TEXT_PROMPT = 'Reply with the single word OK.';
const IMAGE_PROMPT = 'A plain blue circle on a white background.';
const IMAGE_ASPECT_RATIO = '16:9';
const MAX_ERROR_LENGTH = 400;

/** 64×64 PNG: a blue square on white. Vision models refuse tinier images. */
const TEST_IMAGE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAWUlEQVR42u3ZQQ0AIAwEwWqpONTiqaigKWQua2DeF/X4AgAAAAAAAAAAAACgDZBrXw0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAYB7AQwMAAAAAAAAAAADwDeAAPpMuaIpj1jgAAAAASUVORK5CYII=';

/** The step whose settings a kind's main request uses, when it has its own. */
const KIND_FLOWS: Partial<Record<GenerationKind, LlmGenerationFlowId>> = {
  sequenceQuiz: 'sequenceQuiz',
  matchQuiz: 'matchQuiz',
  diagramQuiz: 'diagramQuiz.plan',
  escalation: 'diagramQuiz.agent',
  flashcards: 'flashcards.plan',
  documentFromScreenshot: 'documentFromScreenshot',
  sourceDocumentEnhancement: 'sourceDocumentEnhancement',
  ruleGeneration: 'ruleGeneration',
};

const AGENT_KINDS: ReadonlySet<GenerationKind> = new Set<GenerationKind>([
  'directoryAgent',
  'directoryScopedAgent',
  'agentExecutor',
]);

const TEST_TOOL = {
  type: 'function',
  function: {
    name: 'get_current_folder',
    description: 'Returns the name of the open folder.',
    parameters: { type: 'object', properties: {} },
  },
};

export interface IRouteProbeInput {
  kind: GenerationKind;
  route: IGenerationRoute;
  providerKind: LlmProviderKind;
  providerLabel: string;
  target: IProviderCallTarget;
}

/** Resolves when the provider gave a usable answer; throws with the reason otherwise. */
export async function sendRouteProbe(input: IRouteProbeInput): Promise<void> {
  switch (input.route.modality) {
    case 'text':
      return AGENT_KINDS.has(input.kind)
        ? probeToolChat(input)
        : probeChat(input, TEXT_PROMPT);
    case 'vision':
      return probeVision(input);
    case 'image':
      return probeImage(input);
    case 'embedding':
      return probeEmbedding(input);
    case 'decision':
      return probeDecision(input);
    case 'speech':
      return probeSpeech(input);
    case 'transcription':
      return probeTranscription(input);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Walks objects and arrays: `at(payload, 'choices', 0, 'message')`. */
function at(value: unknown, ...path: Array<string | number>): unknown {
  let current = value;
  for (const key of path) {
    if (Array.isArray(current) && typeof key === 'number') {
      current = current[key];
    } else if (isRecord(current)) {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return current;
}

function isFilledString(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Provider errors come as `error.message`, `error`, `message` or MiniMax's `base_resp`. */
function readErrorMessage(payload: unknown): string | undefined {
  const miniMaxStatus = at(payload, 'base_resp', 'status_code');
  const candidates = [
    at(payload, 'error', 'message'),
    at(payload, 'error'),
    at(payload, 'choices', 0, 'error', 'message'),
    typeof miniMaxStatus === 'number' && miniMaxStatus !== 0
      ? at(payload, 'base_resp', 'status_msg')
      : undefined,
  ];
  return candidates.find(
    (candidate): candidate is string =>
      typeof candidate === 'string' && candidate.length > 0,
  );
}

function shorten(text: string): string {
  return text.length > MAX_ERROR_LENGTH
    ? `${text.slice(0, MAX_ERROR_LENGTH)}…`
    : text;
}

async function post(
  input: IRouteProbeInput,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
): Promise<string> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(ROUTE_PROBE_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    text = await response.text();
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error(
        `${input.providerLabel} did not answer within ${ROUTE_PROBE_TIMEOUT_MS / 1000}s.`,
      );
    }
    throw new Error(`Could not reach ${input.providerLabel}.`);
  }

  const payload = parseJson(text);
  const providerError = readErrorMessage(payload);
  if (!response.ok || providerError) {
    const detail =
      providerError ??
      (isRecord(payload) && typeof payload.message === 'string'
        ? payload.message
        : text.trim() || response.statusText);
    const status = response.ok ? '' : ` ${response.status}`;
    throw new Error(`${input.providerLabel}${status}: ${shorten(detail)}`);
  }
  return text;
}

async function postJson(...args: Parameters<typeof post>): Promise<unknown> {
  return parseJson(await post(...args));
}

function bearerHeaders(input: IRouteProbeInput): Record<string, string> {
  return {
    Authorization: `Bearer ${input.target.apiKey}`,
    ...(input.providerKind === 'openrouter'
      ? { 'HTTP-Referer': 'https://study-forge.app', 'X-Title': 'StudyForge' }
      : {}),
  };
}

const DEFAULT_BASE_URLS: Record<LlmProviderKind, string> = {
  gemini: `${GEMINI_BASE_URL}/openai`,
  openrouter: DEFAULT_OPENROUTER_BASE_URL,
  minimax: DEFAULT_MINIMAX_BASE_URL,
  together: DEFAULT_TOGETHER_BASE_URL,
};

function openAiUrl(input: IRouteProbeInput, path: string): string {
  const baseUrl =
    (input.providerKind === 'gemini' ? undefined : input.target.baseUrl) ??
    DEFAULT_BASE_URLS[input.providerKind];
  return `${baseUrl.replace(/\/$/, '')}${path}`;
}

async function postGemini(
  input: IRouteProbeInput,
  method: 'generateContent' | 'embedContent',
  body: Record<string, unknown>,
): Promise<unknown> {
  const model = input.route.model.replace(/^models\//, '');
  return postJson(
    input,
    `${GEMINI_BASE_URL}/models/${encodeURIComponent(model)}:${method}`,
    { 'x-goog-api-key': input.target.apiKey },
    body,
  );
}

function geminiParts(payload: unknown): unknown[] {
  const parts = at(payload, 'candidates', 0, 'content', 'parts');
  return Array.isArray(parts) ? parts : [];
}

function assertAnswered(answered: boolean, problem: string): void {
  if (!answered) {
    throw new Error(`The model answered, but ${problem}.`);
  }
}

const NO_TEXT = 'sent back no text';

function resolveSettings(kind: GenerationKind): ILlmGenerationRuntimeSettings {
  return resolveLlmGenerationFlowRuntimeSettings(
    DEFAULT_LLM_GENERATION_SETTINGS,
    {
      flowId: KIND_FLOWS[kind],
      profileId: resolveLlmGenerationProfile(kind),
    },
  );
}

async function probeVision(input: IRouteProbeInput): Promise<void> {
  if (input.providerKind === 'gemini') {
    return probeGeminiText(input, [
      { inlineData: { mimeType: 'image/png', data: TEST_IMAGE_BASE64 } },
      { text: TEXT_PROMPT },
    ]);
  }
  return probeChat(input, [
    { type: 'text', text: TEXT_PROMPT },
    {
      type: 'image_url',
      image_url: {
        url: `data:image/png;base64,${TEST_IMAGE_BASE64}`,
        ...(input.providerKind === 'minimax' ? {} : { detail: 'auto' }),
      },
    },
  ]);
}

async function probeChat(
  input: IRouteProbeInput,
  content: string | unknown[],
): Promise<void> {
  if (input.providerKind === 'gemini') {
    return probeGeminiText(input, [{ text: TEXT_PROMPT }]);
  }

  const config: ILlmChatRequestConfig = {
    ...resolveSettings(input.kind),
    model: input.route.model,
  };
  const messages = [{ role: 'user', content }];

  if (input.providerKind === 'together') {
    return probeTogetherChat(input, config, messages);
  }

  const buildBody =
    input.providerKind === 'openrouter'
      ? buildOpenRouterChatBody
      : buildMiniMaxChatBody;
  const payload = await postJson(
    input,
    openAiUrl(input, '/chat/completions'),
    bearerHeaders(input),
    buildBody(config, messages),
  );
  assertAnswered(
    isFilledString(at(payload, 'choices', 0, 'message', 'content')),
    NO_TEXT,
  );
}

async function probeTogetherChat(
  input: IRouteProbeInput,
  config: ILlmChatRequestConfig,
  messages: unknown[],
): Promise<void> {
  const send = (topP: number | undefined) =>
    post(
      input,
      openAiUrl(input, '/chat/completions'),
      { ...bearerHeaders(input), Accept: 'text/event-stream' },
      buildTogetherChatBody({ ...config, topP }, messages),
    );

  let stream: string;
  try {
    stream = await send(config.topP);
  } catch (error) {
    // Production retries once inside the range the model asks for.
    const message = error instanceof Error ? error.message : '';
    const clampedTopP = topPInsideTogetherErrorRange(config.topP, message);
    if (clampedTopP === undefined) {
      throw error;
    }
    stream = await send(clampedTopP);
  }

  assertAnswered(isFilledString(readStreamedText(input, stream)), NO_TEXT);
}

function readStreamedText(input: IRouteProbeInput, stream: string): string {
  let text = '';
  for (const line of stream.split('\n')) {
    if (!line.startsWith('data:')) {
      continue;
    }
    const event = parseJson(line.slice('data:'.length));
    const providerError = readErrorMessage(event);
    if (providerError) {
      throw new Error(`${input.providerLabel}: ${shorten(providerError)}`);
    }
    const delta = at(event, 'choices', 0, 'delta', 'content');
    if (typeof delta === 'string') {
      text += delta;
    }
  }
  return text;
}

async function probeGeminiText(
  input: IRouteProbeInput,
  parts: unknown[],
): Promise<void> {
  const settings = resolveSettings(input.kind);
  const thinkingBudget = resolveGeminiThinkingBudget({
    model: input.route.model,
    thinkingBudget: settings.thinkingBudget,
    disableReasoning: settings.disableReasoning,
  });
  const payload = await postGemini(input, 'generateContent', {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: settings.temperature,
      topK: settings.topK,
      topP: settings.topP,
      maxOutputTokens: settings.maxOutputTokens,
      ...(thinkingBudget !== undefined
        ? { thinkingConfig: { thinkingBudget } }
        : {}),
    },
  });
  assertAnswered(
    geminiParts(payload).some((part) => isFilledString(at(part, 'text'))),
    NO_TEXT,
  );
}

async function probeToolChat(input: IRouteProbeInput): Promise<void> {
  // The plan-execute planner writes a plan without tools or reasoning; the
  // executor and the single-loop agents call tools.
  const isPlanner =
    input.kind === 'directoryAgent' && input.route.workflow === 'agentic';
  const payload = await postJson(
    input,
    openAiUrl(input, '/chat/completions'),
    bearerHeaders(input),
    buildToolChatBody({
      providerKind: input.providerKind,
      config: {
        ...DEFAULT_LLM_GENERATION_SETTINGS,
        disableReasoning: isPlanner,
        model: input.route.model,
      },
      messages: [{ role: 'user', content: TEXT_PROMPT }],
      tools: isPlanner ? [] : [TEST_TOOL],
      stream: false,
    }),
  );
  const message = at(payload, 'choices', 0, 'message');
  assertAnswered(
    isFilledString(at(message, 'content')) ||
      at(message, 'tool_calls', 0) !== undefined,
    'sent back no text or tool call',
  );
}

async function probeImage(input: IRouteProbeInput): Promise<void> {
  const config = {
    model: input.route.model,
    prompt: IMAGE_PROMPT,
    aspectRatio: IMAGE_ASPECT_RATIO,
  };
  let image: unknown;

  switch (input.providerKind) {
    case 'gemini': {
      const { temperature, topK, topP } = DEFAULT_LLM_GENERATION_SETTINGS;
      const payload = await postGemini(input, 'generateContent', {
        contents: [{ role: 'user', parts: [{ text: IMAGE_PROMPT }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          temperature,
          topK,
          topP,
        },
      });
      image = geminiParts(payload)
        .map((part) => at(part, 'inlineData', 'data'))
        .find(isFilledString);
      break;
    }
    case 'openrouter':
      image = at(
        await postJson(
          input,
          openAiUrl(input, '/chat/completions'),
          bearerHeaders(input),
          buildOpenRouterImageBody(config),
        ),
        'choices',
        0,
        'message',
        'images',
        0,
        'image_url',
        'url',
      );
      break;
    case 'together':
      image = at(
        await postJson(
          input,
          openAiUrl(input, '/images/generations'),
          bearerHeaders(input),
          buildTogetherImageBody(config),
        ),
        'data',
        0,
        'b64_json',
      );
      break;
    case 'minimax':
      image = at(
        await postJson(
          input,
          input.target.imageGenerationUrl ?? DEFAULT_MINIMAX_IMAGE_URL,
          bearerHeaders(input),
          buildMiniMaxImageBody(config),
        ),
        'data',
        'image_base64',
        0,
      );
      break;
  }

  assertAnswered(isFilledString(image), 'sent back no image');
}

async function probeEmbedding(input: IRouteProbeInput): Promise<void> {
  const text = 'passage: Route test';
  let vector: unknown;

  if (input.providerKind === 'gemini') {
    const payload = await postGemini(input, 'embedContent', {
      content: { parts: [{ text }] },
    });
    vector = at(payload, 'embedding', 'values');
  } else if (input.providerKind === 'minimax') {
    throw new Error('StudyForge cannot use MiniMax for embeddings.');
  } else {
    const payload = await postJson(
      input,
      openAiUrl(input, '/embeddings'),
      bearerHeaders(input),
      { model: input.route.model, input: [text] },
    );
    vector = at(payload, 'data', 0, 'embedding');
  }

  assertAnswered(
    Array.isArray(vector) && vector.length > 0,
    'sent back no embedding',
  );
}

function requireProvider(
  input: IRouteProbeInput,
  providerKind: LlmProviderKind,
  requirement: string,
): void {
  if (input.providerKind !== providerKind) {
    throw new Error(requirement);
  }
}

async function probeDecision(input: IRouteProbeInput): Promise<void> {
  requireProvider(
    input,
    'openrouter',
    'Decision models need an OpenRouter connection.',
  );
  // The Decisions API lives outside the base URL's `/api/v1` prefix.
  const url = new URL(
    '/api/alpha/decisions',
    input.target.baseUrl ?? DEFAULT_OPENROUTER_BASE_URL,
  ).toString();
  const payload = await postJson(input, url, bearerHeaders(input), {
    model: input.route.model,
    state: 'Explain how a request travels from a browser to a web server.',
    questions: {
      route_test: {
        type: 'noul',
        instructions: 'Is this text written in English?',
        criteria: {
          true: 'The text is English.',
          false: 'The text is in another language.',
        },
      },
    },
  });
  assertAnswered(
    typeof at(payload, 'answers', 'route_test', 'noul') === 'number',
    'made no decision',
  );
}

async function probeSpeech(input: IRouteProbeInput): Promise<void> {
  requireProvider(input, 'gemini', 'Narration needs a Gemini connection.');
  const payload = await postGemini(input, 'generateContent', {
    contents: [{ role: 'user', parts: [{ text: 'This is a short test.' }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode: 'en-US',
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: input.route.voice || DEFAULT_DOCUMENT_NARRATION_VOICE,
          },
        },
      },
    },
  });
  assertAnswered(
    geminiParts(payload).some((part) =>
      isFilledString(at(part, 'inlineData', 'data')),
    ),
    'sent back no audio',
  );
}

/** One second of silence: mono 16-bit PCM at 8 kHz in a WAV container. */
function buildSilentWavBase64(): string {
  const sampleRate = 8_000;
  const dataBytes = sampleRate * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataBytes, 40);
  return wav.toString('base64');
}

async function probeTranscription(input: IRouteProbeInput): Promise<void> {
  requireProvider(input, 'gemini', 'Spoken answers need a Gemini connection.');
  const payload = await postGemini(input, 'generateContent', {
    systemInstruction: {
      parts: [{ text: 'Write down the speech in the recording, if any.' }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: { mimeType: 'audio/wav', data: buildSilentWavBase64() },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseJsonSchema: {
        type: 'object',
        properties: { speech: { type: 'boolean' }, text: { type: 'string' } },
        required: ['speech', 'text'],
      },
    },
  });
  assertAnswered(
    geminiParts(payload).some((part) => isFilledString(at(part, 'text'))),
    NO_TEXT,
  );
}

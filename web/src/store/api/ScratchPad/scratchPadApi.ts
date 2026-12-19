import { baseApi } from '../baseApi';
import type {
  IClearScratchPadAvoidedQuestionsApiResponse,
  IClearScratchPadAvoidedQuestionsRequest,
  IEvaluateScratchPadAnswerApiResponse,
  IEvaluateScratchPadAnswerRequest,
  IRegenerateScratchPadQuestionApiResponse,
  IRegenerateScratchPadQuestionRequest,
  ISaveScratchPadAnswerApiResponse,
  ISaveScratchPadAnswerRequest,
  ITranscribeScratchPadAnswerApiResponse,
  ITranscribeScratchPadAnswerRequest,
} from './IScratchPadApi';
import { readSpokenAnswerClip } from './spokenAnswerClips';

export const scratchPadApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    regenerateScratchPadQuestion: builder.mutation<
      IRegenerateScratchPadQuestionApiResponse,
      IRegenerateScratchPadQuestionRequest
    >({
      query: (data) => ({
        functionName: 'regenerateScratchPadQuestion',
        data,
        timeout: 120_000,
      }),
    }),
    clearScratchPadAvoidedQuestions: builder.mutation<
      IClearScratchPadAvoidedQuestionsApiResponse,
      IClearScratchPadAvoidedQuestionsRequest
    >({
      query: (data) => ({
        functionName: 'clearScratchPadAvoidedQuestions',
        data,
        timeout: 60_000,
      }),
    }),
    evaluateScratchPadAnswer: builder.mutation<
      IEvaluateScratchPadAnswerApiResponse,
      IEvaluateScratchPadAnswerRequest
    >({
      query: (data) => ({
        functionName: 'evaluateScratchPadAnswerCallable',
        data,
        timeout: 120_000,
      }),
    }),
    saveScratchPadAnswer: builder.mutation<
      ISaveScratchPadAnswerApiResponse,
      ISaveScratchPadAnswerRequest
    >({
      query: (data) => ({
        functionName: 'saveScratchPadAnswer',
        data,
        timeout: 60_000,
      }),
    }),
    transcribeScratchPadAnswer: builder.mutation<
      ITranscribeScratchPadAnswerApiResponse,
      ITranscribeScratchPadAnswerRequest
    >({
      query: ({ clipId, ...request }) => ({
        functionName: 'transcribeScratchPadAnswer',
        data: { ...request, ...readSpokenAnswerClip(clipId) },
        timeout: 60_000,
      }),
    }),
  }),
});

export const {
  useRegenerateScratchPadQuestionMutation,
  useClearScratchPadAvoidedQuestionsMutation,
  useEvaluateScratchPadAnswerMutation,
  useSaveScratchPadAnswerMutation,
  useTranscribeScratchPadAnswerMutation,
} = scratchPadApi;

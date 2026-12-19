import type {
  ApiResponse,
  ClearScratchPadAvoidedQuestionsRequest,
  ClearScratchPadAvoidedQuestionsResponse,
  EvaluateScratchPadAnswerRequest,
  EvaluateScratchPadAnswerResponse,
  RegenerateScratchPadQuestionRequest,
  RegenerateScratchPadQuestionResponse,
  SaveScratchPadAnswerRequest,
  SaveScratchPadAnswerResponse,
  TranscribeScratchPadAnswerRequest,
  TranscribeScratchPadAnswerResponse,
} from '@shared-types';

export type IRegenerateScratchPadQuestionRequest =
  RegenerateScratchPadQuestionRequest;
export type IRegenerateScratchPadQuestionResponse =
  RegenerateScratchPadQuestionResponse;

export type IRegenerateScratchPadQuestionApiResponse =
  ApiResponse<IRegenerateScratchPadQuestionResponse>;

export type IClearScratchPadAvoidedQuestionsRequest =
  ClearScratchPadAvoidedQuestionsRequest;
export type IClearScratchPadAvoidedQuestionsApiResponse =
  ApiResponse<ClearScratchPadAvoidedQuestionsResponse>;

export type IEvaluateScratchPadAnswerRequest = EvaluateScratchPadAnswerRequest;
export type IEvaluateScratchPadAnswerApiResponse =
  ApiResponse<EvaluateScratchPadAnswerResponse>;

export type ISaveScratchPadAnswerRequest = SaveScratchPadAnswerRequest;
export type ISaveScratchPadAnswerApiResponse =
  ApiResponse<SaveScratchPadAnswerResponse>;

/** Names the recording instead of holding it. See `spokenAnswerClips`. */
export type ITranscribeScratchPadAnswerRequest = Omit<
  TranscribeScratchPadAnswerRequest,
  'audioBase64' | 'mimeType'
> & { clipId: string };
export type ITranscribeScratchPadAnswerApiResponse =
  ApiResponse<TranscribeScratchPadAnswerResponse>;

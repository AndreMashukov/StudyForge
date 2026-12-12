import type {
  IStartDocumentVoiceSessionResponse,
  StartDocumentVoiceSessionRequest,
} from '@shared-types';
import { baseApi } from '../baseApi';

export const documentVoiceApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    startDocumentVoice: builder.mutation<
      IStartDocumentVoiceSessionResponse,
      StartDocumentVoiceSessionRequest
    >({
      query: (data) => ({
        functionName: 'startDocumentVoice',
        data,
        timeout: 30_000,
      }),
    }),
  }),
});

export const { useStartDocumentVoiceMutation } = documentVoiceApi;

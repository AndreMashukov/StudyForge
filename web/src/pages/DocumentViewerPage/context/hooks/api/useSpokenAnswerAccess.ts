import type { SpokenAnswerAccess } from '../../../../../components/DocumentHtmlContent/SpokenAnswer';
import {
  selectFeatureAvailability,
  useGetUsageSummaryQuery,
} from '../../../../../store/api/Usage/usageApi';

export const useSpokenAnswerAccess = (
  hasScratchPads: boolean,
): SpokenAnswerAccess => {
  const { data, isError } = useGetUsageSummaryQuery(undefined, {
    skip: !hasScratchPads,
  });
  // If the plan could not be read, offer the microphone: the server decides.
  if (!data) return isError ? 'included' : 'loading';
  return selectFeatureAvailability(data, 'scratchPadTranscription')?.enabled ===
    false
    ? 'locked'
    : 'included';
};

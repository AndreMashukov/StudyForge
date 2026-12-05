import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import type { AgentReferencedItemType } from '@shared-types';
import { userCollection } from './firestorePaths';

const collections = {
  document: 'documents',
  quiz: 'quizzes',
  flashcard: 'flashcardSets',
  slideDeck: 'slideDecks',
  diagramQuiz: 'diagramQuizzes',
  sequenceQuiz: 'sequenceQuizzes',
  matchQuiz: 'matchQuizzes',
};
export interface IAgentGenerationTarget {
  userId: string;
  itemType: AgentReferencedItemType;
  id: string;
}
export interface IAgentGenerationStatus {
  title: string;
  status: string;
  error?: string;
}
function targetRef(input: IAgentGenerationTarget) {
  if (input.itemType === 'directory')
    throw new Error('Directories are not generated.');
  return doc(
    userCollection(input.userId, collections[input.itemType]),
    input.id,
  );
}
function readStatus(
  data: Record<string, unknown> | undefined,
): IAgentGenerationStatus {
  if (!data) return { title: '', status: 'Deleted' };
  const status = data.generationStatus;
  return {
    title: typeof data.title === 'string' ? data.title : '',
    status:
      status === 'pending'
        ? 'Generating…'
        : status === 'failed'
          ? 'Generation failed'
          : 'Ready',
    ...(typeof data.generationError === 'string'
      ? { error: data.generationError }
      : {}),
  };
}
export async function getAgentGenerationStatus(
  input: IAgentGenerationTarget,
): Promise<IAgentGenerationStatus> {
  return readStatus((await getDoc(targetRef(input))).data());
}
export function subscribeAgentGenerationStatus(
  input: IAgentGenerationTarget,
  onStatus: (status: IAgentGenerationStatus) => void,
  onError: (error: Error) => void,
): () => void {
  return onSnapshot(
    targetRef(input),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!snapshot.metadata.fromCache) onStatus(readStatus(snapshot.data()));
    },
    onError,
  );
}

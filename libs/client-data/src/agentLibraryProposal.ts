import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import {
  agentLibraryProposalSchema,
  type AgentLibraryProposal,
  type ApproveAgentLibraryChangesRequest,
} from '@shared-types';
import { agentThreadRef } from './firestorePaths';

function proposalRef(userId: string, input: ApproveAgentLibraryChangesRequest) {
  return doc(
    agentThreadRef(userId, input.threadId),
    'libraryProposals',
    input.proposalId,
  );
}

function readProposal(data: unknown): AgentLibraryProposal | null {
  const parsed = agentLibraryProposalSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

export async function getAgentLibraryProposal(
  userId: string,
  input: ApproveAgentLibraryChangesRequest,
): Promise<AgentLibraryProposal | null> {
  return readProposal((await getDoc(proposalRef(userId, input))).data());
}

export function subscribeAgentLibraryProposal(
  userId: string,
  input: ApproveAgentLibraryChangesRequest,
  onProposal: (proposal: AgentLibraryProposal | null) => void,
  onError: (error: Error) => void,
): () => void {
  return onSnapshot(
    proposalRef(userId, input),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!snapshot.metadata.fromCache)
        onProposal(readProposal(snapshot.data()));
    },
    onError,
  );
}

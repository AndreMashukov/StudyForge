import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Text } from '@studyforge/mobile-ui';
import {
  formatAgentLibraryChange,
  type AgentLibraryProposal,
  type ApproveAgentLibraryChangesRequest,
} from '@shared-types';
import { subscribeAgentLibraryProposal } from '@studyforge/client-data/agentLibraryProposal';
import { approveAgentLibraryChanges } from '../../lib/api/studyforgeApi';
import { useAuthUser } from '../auth/hooks/useAuthUser';

export function AgentLibraryProposalCard({
  request,
}: {
  request: ApproveAgentLibraryChangesRequest;
}) {
  const { user } = useAuthUser();
  const [proposal, setProposal] = useState<AgentLibraryProposal | null>();
  const [approving, setApproving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const userId = user?.uid;
  const { threadId, proposalId } = request;

  useEffect(() => {
    if (!userId) return;
    return subscribeAgentLibraryProposal(
      userId,
      { threadId, proposalId },
      setProposal,
      () => setProposal(null),
    );
  }, [userId, threadId, proposalId]);

  async function handleApproval() {
    setError('');
    setApproving(true);
    try {
      await approveAgentLibraryChanges({
        ...request,
        ...(proposal?.canRetry && proposal.status === 'failed'
          ? { retry: true }
          : {}),
      });
      setSubmitted(true);
    } catch {
      setError('Could not approve the changes. Try again.');
    } finally {
      setApproving(false);
    }
  }

  if (!proposal) {
    return (
      <Text tone="muted">
        {proposal === undefined
          ? 'Loading the preview…'
          : 'Preview unavailable.'}
      </Text>
    );
  }

  const expired = Date.parse(proposal.expiresAt) <= Date.now();
  const applying =
    proposal.status === 'applying' ||
    (proposal.status === 'pending' && submitted);
  const canApprove =
    (proposal.status === 'pending' && !expired && !submitted) ||
    (proposal.status === 'failed' && proposal.canRetry === true);
  const changes = proposal.entries.map((entry, index) => ({
    entry,
    done: index < proposal.completedCount,
  }));
  const deletes = changes.filter(({ entry }) => entry.operation === 'delete');

  return (
    <View className="gap-2 rounded-2xl border border-border p-3">
      <Text className="font-sans-medium">Library changes</Text>
      {changes
        .filter(({ entry }) => entry.operation !== 'delete')
        .map(({ entry, done }) => (
          <Text
            key={`${entry.operation}:${entry.itemType}:${entry.id}`}
            variant="caption"
          >
            {done ? 'Done · ' : ''}
            {entry.operation === 'create' ? 'Create · ' : 'Move · '}
            {formatAgentLibraryChange(entry)}
          </Text>
        ))}
      {deletes.length > 0 ? (
        <View className="gap-1">
          <Text tone="destructive" variant="caption">
            Permanent deletions
          </Text>
          {deletes.map(({ entry, done }) => (
            <Text key={`${entry.itemType}:${entry.id}`} variant="caption">
              {done ? 'Done · ' : ''}
              {formatAgentLibraryChange(entry)}
            </Text>
          ))}
        </View>
      ) : null}
      {applying ? (
        <Text tone="muted">{`Applying changes… ${proposal.completedCount} of ${proposal.entries.length}`}</Text>
      ) : null}
      {proposal.status === 'completed' ? (
        <Text tone="muted">{`Applied ${proposal.completedCount} changes.`}</Text>
      ) : null}
      {proposal.status === 'pending' && expired ? (
        <Text tone="muted">
          This preview expired. Ask the agent for a fresh plan.
        </Text>
      ) : null}
      {proposal.status === 'failed' ? (
        <Text tone="muted">{`${proposal.completedCount} of ${proposal.entries.length} changes applied.`}</Text>
      ) : null}
      {proposal.error || error ? (
        <Text tone="destructive">{proposal.error || error}</Text>
      ) : null}
      {canApprove ? (
        <Button
          label={
            approving
              ? 'Approving…'
              : proposal.status === 'failed'
                ? 'Retry remaining'
                : 'Apply changes'
          }
          size="sm"
          variant={deletes.length > 0 ? 'destructive' : 'primary'}
          disabled={approving}
          onPress={() => void handleApproval()}
        />
      ) : null}
    </View>
  );
}

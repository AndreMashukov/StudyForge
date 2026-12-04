import { useState } from 'react';
import { skipToken } from '@reduxjs/toolkit/query';
import { useAuth } from '../../contexts/AuthContext';
import {
  formatAgentLibraryChange,
  type ApproveAgentLibraryChangesRequest,
} from '@shared-types';
import {
  useApproveAgentLibraryChangesMutation,
  useGetAgentLibraryProposalQuery,
} from '../../store/api/AgentThread/AgentThreadApi';
import { Button } from '../ui/Button';

export function AgentLibraryProposalCard({
  request,
}: {
  request: ApproveAgentLibraryChangesRequest;
}) {
  const { user } = useAuth();
  const { currentData: proposal, isLoading } = useGetAgentLibraryProposalQuery(
    user ? { ...request, userId: user.uid } : skipToken,
  );
  const [approve, { isLoading: approving }] =
    useApproveAgentLibraryChangesMutation();
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  async function handleApproval() {
    setError('');
    try {
      await approve({
        ...request,
        ...(proposal?.canRetry && proposal.status === 'failed'
          ? { retry: true }
          : {}),
      }).unwrap();
      setSubmitted(true);
    } catch {
      setError('Could not approve the changes. Try again.');
    }
  }

  if (!proposal) {
    return (
      <p className="mt-3 text-muted-foreground">
        {isLoading ? 'Loading the preview…' : 'Preview unavailable.'}
      </p>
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
    <section className="mt-3 space-y-2 rounded-lg border border-border p-3">
      <h3 className="font-medium">Library changes</h3>
      <div className="max-h-72 space-y-2 overflow-y-auto">
        {changes
          .filter(({ entry }) => entry.operation !== 'delete')
          .map(({ entry, done }) => (
            <p
              key={`${entry.operation}:${entry.itemType}:${entry.id}`}
              className="text-xs break-words"
            >
              {done ? 'Done · ' : ''}
              {entry.operation === 'create' ? 'Create · ' : 'Move · '}
              {formatAgentLibraryChange(entry)}
            </p>
          ))}
        {deletes.length > 0 ? (
          <div className="space-y-1">
            <h4 className="text-xs font-medium text-destructive">
              Permanent deletions
            </h4>
            {deletes.map(({ entry, done }) => (
              <p
                key={`${entry.itemType}:${entry.id}`}
                className="text-xs break-words"
              >
                {done ? 'Done · ' : ''}
                {formatAgentLibraryChange(entry)}
              </p>
            ))}
          </div>
        ) : null}
      </div>
      <div role="status" className="text-xs text-muted-foreground">
        {applying
          ? `Applying changes… ${proposal.completedCount} of ${proposal.entries.length}`
          : null}
        {proposal.status === 'completed'
          ? proposal.completedCount
            ? `Applied ${proposal.completedCount} changes.`
            : 'Items were already deleted.'
          : null}
        {proposal.status === 'pending' && expired
          ? 'This preview expired. Ask the agent for a fresh plan.'
          : null}
        {proposal.status === 'failed'
          ? `${proposal.completedCount} of ${proposal.entries.length} changes applied. `
          : null}
        {proposal.error}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {canApprove ? (
        <Button
          type="button"
          size="sm"
          variant={deletes.length > 0 ? 'destructive' : 'default'}
          disabled={approving}
          onClick={() => void handleApproval()}
        >
          {approving
            ? 'Approving…'
            : proposal.status === 'failed'
              ? 'Retry remaining'
              : 'Apply changes'}
        </Button>
      ) : null}
    </section>
  );
}

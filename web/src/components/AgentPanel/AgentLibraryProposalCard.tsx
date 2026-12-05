import { useId, useState } from 'react';
import { skipToken } from '@reduxjs/toolkit/query';
import { Check, ChevronDown, ChevronRight, FolderTree } from 'lucide-react';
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
import { useNowWhile } from './hooks/useNowWhile';

interface IAgentLibraryProposalCard {
  request: ApproveAgentLibraryChangesRequest;
  onRevise?: () => void;
  onRefresh?: () => void;
}

export const AgentLibraryProposalCard = ({
  request,
  onRevise,
  onRefresh,
}: IAgentLibraryProposalCard) => {
  const { user } = useAuth();
  const { currentData: proposal, isLoading } = useGetAgentLibraryProposalQuery(
    user ? { ...request, userId: user.uid } : skipToken,
  );
  const [approve, { isLoading: approving }] =
    useApproveAgentLibraryChangesMutation();
  const [submitted, setSubmitted] = useState(false);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const detailId = useId();
  const now = useNowWhile(
    proposal?.status === 'pending' || proposal?.status === 'failed',
    1000,
  );

  async function handleApproval() {
    setError('');
    setExpanded(true);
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
  if (!proposal)
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        {isLoading
          ? 'Loading the preview…'
          : 'Preview unavailable. Reopen this conversation to try again.'}
      </p>
    );
  const expired = Date.parse(proposal.expiresAt) <= now;
  const applying =
    proposal.status === 'applying' ||
    (proposal.status === 'pending' && submitted);
  const canApprove =
    !expired &&
    ((proposal.status === 'pending' && !submitted) ||
      (proposal.status === 'failed' && proposal.canRetry));
  const isExpanded = expanded ?? (applying || proposal.status === 'failed');
  const changes = proposal.entries.map((entry, index) => ({
    entry,
    done: index < proposal.completedCount,
  }));
  const deletes = changes.filter(({ entry }) => entry.operation === 'delete');
  const creates = changes.filter(
    ({ entry }) => entry.operation === 'create',
  ).length;
  const moves = changes.filter(
    ({ entry }) => entry.operation === 'move',
  ).length;
  const status = applying
    ? 'Applying changes'
    : proposal.status === 'completed'
      ? 'Changes applied'
      : proposal.status === 'failed'
        ? 'Needs attention'
        : expired
          ? 'Preview expired'
          : proposal.status === 'stale'
            ? 'Preview out of date'
            : 'Awaiting review';

  return (
    <section
      className="mt-4 overflow-hidden rounded-xl border border-border bg-card"
      aria-label="Library change proposal"
    >
      <div className="space-y-3 p-4">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <FolderTree size={17} className="text-primary" aria-hidden="true" />{' '}
          Library changes
        </h3>
        <span className="inline-block rounded bg-primary/10 px-2 py-1 text-[10px] text-primary">
          {status}
        </span>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <span>{creates} to create</span>
          <span>{moves} to move</span>
          <span className={deletes.length ? 'text-destructive' : ''}>
            {deletes.length
              ? `${deletes.length} permanent deletions`
              : 'No deletions'}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5 text-xs"
          aria-expanded={isExpanded}
          aria-controls={detailId}
          onClick={() => setExpanded(!isExpanded)}
        >
          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {isExpanded ? 'Hide details' : 'Review changes'}
        </Button>
      </div>
      <div
        id={detailId}
        hidden={!isExpanded}
        className="border-t border-border"
      >
        <div className="max-h-72 overflow-y-auto overscroll-contain">
          {changes
            .filter(({ entry }) => entry.operation !== 'delete')
            .map(({ entry, done }) => (
              <div
                key={`${entry.operation}:${entry.itemType}:${entry.id}`}
                className="flex gap-2 border-b border-border px-4 py-3 text-xs leading-relaxed"
              >
                {done ? (
                  <Check
                    size={14}
                    className="mt-0.5 shrink-0 text-accent"
                    aria-label="Done"
                  />
                ) : null}
                <p className="min-w-0 break-words">
                  <span className="text-muted-foreground">
                    {entry.operation === 'create' ? 'Create' : 'Move'} ·{' '}
                  </span>
                  {formatAgentLibraryChange(entry)}
                </p>
              </div>
            ))}
          {deletes.length ? (
            <section className="space-y-2 px-4 py-3">
              <h4 className="text-xs font-medium text-destructive">
                Permanent deletions
              </h4>
              {deletes.map(({ entry, done }) => (
                <p
                  key={`${entry.itemType}:${entry.id}`}
                  className="break-words text-xs leading-relaxed"
                >
                  {done ? 'Done · ' : ''}
                  {formatAgentLibraryChange(entry)}
                </p>
              ))}
            </section>
          ) : null}
        </div>
        <div className="space-y-3 p-4">
          <div
            role="status"
            className="text-xs leading-relaxed text-muted-foreground"
          >
            {applying
              ? `Applying changes… ${proposal.completedCount} of ${proposal.entries.length}`
              : null}
            {proposal.status === 'completed'
              ? `Applied ${proposal.completedCount} changes.`
              : null}
            {proposal.status === 'failed'
              ? `${proposal.completedCount} of ${proposal.entries.length} changes applied. `
              : null}
            {proposal.status === 'pending' && expired
              ? 'This preview expired. Request a fresh proposal before applying changes.'
              : null}
            {proposal.status === 'stale'
              ? 'Your library changed since this preview. Request a fresh proposal.'
              : null}
            {proposal.error}
          </div>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          {canApprove ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={deletes.length ? 'destructive' : 'default'}
                disabled={approving}
                onClick={() => void handleApproval()}
              >
                {approving
                  ? 'Approving…'
                  : proposal.status === 'failed'
                    ? 'Retry remaining'
                    : `Apply ${proposal.entries.length} changes`}
              </Button>
              {onRevise ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onRevise}
                >
                  Ask for a revision
                </Button>
              ) : null}
            </div>
          ) : null}
          {(expired || proposal.status === 'stale') && onRefresh ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefresh}
            >
              Request a fresh proposal
            </Button>
          ) : null}
          {proposal.status !== 'completed' ? (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {deletes.length
                ? 'The listed documents and linked artifacts will be permanently deleted. This cannot be undone.'
                : 'Moves preserve content and source links. Nothing changes until you apply this proposal.'}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
};

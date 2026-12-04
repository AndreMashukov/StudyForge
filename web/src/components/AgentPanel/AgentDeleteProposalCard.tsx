import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { usePrepareAgentDeleteMutation } from '../../store/api/AgentThread/AgentThreadApi';
import { AgentLibraryProposalCard } from './AgentLibraryProposalCard';
import { useDeleteRuleMutation } from '../../store/api/Rules/rulesApi';
import { IAgentDeleteProposalCard } from './IAgentPanel';

const DELETE_TARGET_LABELS: Record<
  IAgentDeleteProposalCard['proposal']['targetType'],
  string
> = {
  directory: 'folder',
  document: 'document',
  quiz: 'quiz',
  rule: 'prompt',
};

export const AgentDeleteProposalCard: React.FC<IAgentDeleteProposalCard> = ({
  threadId,
  messageId,
  proposal,
  onConfirmed,
}) => {
  const [prepareDelete, { data: review }] = usePrepareAgentDeleteMutation();
  const [deleteRule] = useDeleteRuleMutation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setLoading(true);
    setError(null);

    try {
      if (proposal.targetType !== 'rule') {
        await prepareDelete({
          threadId,
          messageId,
          targetType: proposal.targetType,
          targetId: proposal.targetId,
        }).unwrap();
        return;
      }
      await deleteRule({ ruleId: proposal.targetId }).unwrap();
      onConfirmed();
    } catch (confirmError) {
      setError(
        confirmError instanceof Error ? confirmError.message : 'Delete failed',
      );
    } finally {
      setLoading(false);
    }
  };

  if (review?.alreadyDeleted)
    return (
      <p className="text-sm text-muted-foreground">
        Already deleted: {proposal.label}
      </p>
    );
  if (review?.proposalId)
    return (
      <AgentLibraryProposalCard
        request={{ threadId, proposalId: review.proposalId }}
      />
    );

  return (
    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
      <div className="mb-2 flex items-center gap-2 font-medium text-destructive">
        <Trash2 size={14} aria-hidden="true" />
        <span>
          Delete {DELETE_TARGET_LABELS[proposal.targetType]}: {proposal.label}
        </span>
      </div>
      {proposal.reason ? (
        <p className="mb-2 text-muted-foreground">{proposal.reason}</p>
      ) : null}
      {error ? <p className="mb-2 text-destructive">{error}</p> : null}
      <Button
        type="button"
        variant="destructive"
        size="sm"
        disabled={loading}
        onClick={() => void handleConfirm()}
      >
        {loading
          ? 'Loading...'
          : proposal.targetType === 'rule'
            ? 'Confirm delete'
            : 'Review deletion'}
      </Button>
    </div>
  );
};

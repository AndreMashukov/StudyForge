import { useMemo } from 'react';
import { Check, Copy, Sparkles } from 'lucide-react';
import {
  agentReferencedItemTypeSchema,
  normalizeAgentReplyMarkdown,
  type AgentReferencedItem,
} from '@shared-types';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { useToast } from '../Toast';
import { cn } from '../../lib/utils';
import { stripAgentThinkingContent } from '../../utils/stripAgentThinkingContent';
import { AgentLibraryProposalCard } from './AgentLibraryProposalCard';
import { AgentDeleteProposalCard } from './AgentDeleteProposalCard';
import { AgentReferencedItemCard } from './AgentReferencedItemCard';
import type { IAgentChatMessage } from './IAgentPanel';
import { useSmoothedText } from './hooks/useSmoothedText';
import { AgentPromptChip } from './AgentPromptChip';

const TURN_STATUS_LABELS: Record<string, string> = {
  cancelled: 'Stopped',
  failed: 'Couldn’t finish',
  incomplete: 'Incomplete',
};
function liveStatusText(entry: IAgentChatMessage['entry']): string {
  const live = entry.live;
  if (!live) return '';
  return live.cancelRequested
    ? 'Stopping…'
    : live.statusMessage ||
        (live.status === 'queued' ? 'Starting…' : 'Working…');
}

export const AgentChatMessage = ({
  threadId,
  entry,
  proposedDeletes,
  onDeleteConfirmed,
  onReviseProposal,
  onRefreshProposal,
  onRetryArtifact,
  onRecoverResponse,
}: IAgentChatMessage) => {
  const { showToast } = useToast();
  const isAssistant = entry.role === 'assistant';
  const isLive = Boolean(entry.live);
  const content = isAssistant
    ? normalizeAgentReplyMarkdown(stripAgentThinkingContent(entry.content))
    : stripAgentThinkingContent(entry.content);
  const shownContent = useSmoothedText(content, isLive);
  const statusLabel = entry.turnStatus
    ? TURN_STATUS_LABELS[entry.turnStatus]
    : undefined;
  const items = useMemo(() => {
    const items: AgentReferencedItem[] = [...entry.referencedItems];
    for (const action of entry.executedActions) {
      const kind = agentReferencedItemTypeSchema.safeParse(
        action.entityType === 'flashcardSet' ? 'flashcard' : action.entityType,
      );
      if (
        action.jobId &&
        action.entityId &&
        kind.success &&
        !items.some(
          (item) => item.id === action.entityId && item.itemType === kind.data,
        )
      ) {
        items.push({
          id: action.entityId,
          itemType: kind.data,
          title: '',
        });
      }
    }
    return items;
  }, [entry.executedActions, entry.referencedItems]);
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(content);
      showToast('Response copied', 'success');
    } catch {
      showToast('Select the response text to copy it in this browser.', 'info');
    }
  }

  if (!isAssistant)
    return (
      <div className="flex justify-end">
        <div
          className={cn(
            'max-w-[92%] rounded-[20px] rounded-br-md border border-primary/20 bg-primary/10 px-4 py-3 text-sm leading-relaxed sm:max-w-[85%] sm:text-base',
            entry.pending && 'opacity-70',
          )}
        >
          {entry.agentPromptName ? (
            <AgentPromptChip name={entry.agentPromptName} />
          ) : null}
          {content.trim() ? (
            <p
              className={cn(
                'whitespace-pre-wrap break-words',
                entry.agentPromptName && 'mt-2',
              )}
            >
              {content}
            </p>
          ) : null}
          {entry.promptContext ? (
            <p
              className="mt-2 truncate text-[10px] text-muted-foreground"
              title={entry.promptContext.path}
            >
              {entry.promptContext.label}
            </p>
          ) : null}
        </div>
      </div>
    );

  return (
    <article className="min-w-0">
      <div className="mb-3 flex items-center gap-2 text-xs font-medium text-foreground/85">
        <Sparkles size={17} className="text-primary" aria-hidden="true" />
        StudyForge
      </div>
      {isLive ? (
        <div
          role="status"
          className="mb-3 flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Spinner size="xs" />
          {liveStatusText(entry)}
        </div>
      ) : null}
      {shownContent.trim() ? (
        <MarkdownRenderer
          content={shownContent}
          richContent
          deferRichBlocks={isLive}
          className="min-w-0 text-base leading-relaxed [&_li]:text-base [&_p]:text-base [&_p:last-child]:!mb-0 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_ul:last-child]:!mb-0 [&_ol:last-child]:!mb-0"
        />
      ) : !isLive && !statusLabel && !entry.questions?.length ? (
        <p className="text-sm text-muted-foreground">No response text.</p>
      ) : null}
      {entry.live?.stuck ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Still working. This is taking longer than usual.
        </p>
      ) : null}
      {statusLabel ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{statusLabel}</span>
          {entry.turnStatus !== 'cancelled' && onRecoverResponse ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={onRecoverResponse}
            >
              Continue request
            </Button>
          ) : null}
        </div>
      ) : null}
      {!isLive
        ? items.map((item) => (
            <AgentReferencedItemCard
              key={`${item.itemType}:${item.id}`}
              item={item}
              onRetry={onRetryArtifact}
            />
          ))
        : null}
      {!isLive && entry.libraryProposal ? (
        <AgentLibraryProposalCard
          request={entry.libraryProposal}
          onRevise={onReviseProposal}
          onRefresh={onRefreshProposal}
        />
      ) : null}
      {!isLive
        ? proposedDeletes
            .filter(
              (proposal) =>
                !entry.libraryProposal || proposal.targetType === 'rule',
            )
            .map((proposal) => (
              <AgentDeleteProposalCard
                key={`${proposal.targetType}-${proposal.targetId}`}
                threadId={threadId}
                messageId={entry.id}
                proposal={proposal}
                onConfirmed={() => onDeleteConfirmed(proposal)}
              />
            ))
        : null}
      {!isLive && content.trim() ? (
        <div className="mt-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground"
            aria-label="Copy response"
            title="Copy response"
            onClick={() => void handleCopy()}
          >
            <Copy size={14} />
          </Button>
        </div>
      ) : null}
      {entry.turnStatus === 'completed' &&
      !content.trim() &&
      !items.length &&
      !entry.libraryProposal &&
      !entry.questions?.length ? (
        <Check
          size={13}
          className="mt-2 text-muted-foreground"
          aria-label="Finished"
        />
      ) : null}
    </article>
  );
};

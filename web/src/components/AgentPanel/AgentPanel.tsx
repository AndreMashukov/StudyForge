import React, { useCallback, useMemo, useRef, useState } from 'react';
import { FileText, FolderTree, ListChecks, Sparkles, X } from 'lucide-react';
import type { AgentProposedDelete } from '@shared-types';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { useAppSelector } from '../../hooks/redux';
import { selectSidebarIsOpen } from '../../store/slices/uiSlice';
import { useAppFullscreen } from '../../contexts/FullscreenContext';
import { useListAgentThreadsQuery } from '../../store/api/AgentThread';
import { AgentChatMessage } from './AgentChatMessage';
import { AgentQuestionCard } from './AgentQuestionCard';
import { findOpenAgentQuestions } from '../../services/agentConversation';
import { AgentThreadHistoryMenu } from './AgentThreadHistoryMenu';
import type { IAgentPanel } from './IAgentPanel';
import { isAgentThreadMissingError } from './agentPanelErrors';
import {
  useAgentConversation,
  type IAgentPendingTurn,
} from './hooks/useAgentConversation';
import { useAgentPanelEffects } from './hooks/useAgentPanelEffects';
import { useAgentPanelHandlers } from './hooks/useAgentPanelHandlers';
import { useAgentPanelThread } from './hooks/useAgentPanelThread';
import { useIsMobileOverlay } from './hooks/useIsMobileOverlay';
import { useAgentPromptSlashMenu } from './hooks/useAgentPromptSlashMenu';
import { useAgentComposerDraft } from './hooks/useAgentComposerDraft';
import { useAgentKeyboardInset } from './hooks/useAgentKeyboardInset';
import { useAgentLocationContext } from './useAgentLocationContext';
import { agentStudyContext } from './agentStudyContext';
import { useStudyActivity } from '../../hooks/useStudyActivity';
import { AgentComposer } from './AgentComposer';
import './AgentPanel.css';

function deleteProposalKey(
  entryId: string,
  proposal: Pick<AgentProposedDelete, 'targetType' | 'targetId'>,
): string {
  return `${entryId}:${proposal.targetType}:${proposal.targetId}`;
}

export const AgentPanel: React.FC<IAgentPanel> = ({
  scope = 'workspace',
  directoryId,
  onMutated,
  onClose,
  variant = 'embedded',
  className,
  initialInput,
  pinnedThreadId,
  initialThread,
}) => {
  const { user } = useAuth();
  const userId = user?.uid;
  const [error, setError] = useState<string | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const [pendingTurn, setPendingTurn] = useState<IAgentPendingTurn | null>(
    null,
  );
  const [dismissedQuestionsId, setDismissedQuestionsId] = useState<
    string | null
  >(null);
  const [confirmedDeleteKeys, setConfirmedDeleteKeys] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const sidebarIsOpen = useAppSelector(selectSidebarIsOpen);
  const { isAppFullscreen } = useAppFullscreen();
  const isOverlay = variant === 'overlay';
  const isMobile = useIsMobileOverlay(isOverlay);
  const keyboardInset = useAgentKeyboardInset(isOverlay && isMobile);
  const locationContext = useAgentLocationContext();
  const { threadId, selectThread, rememberThread } = useAgentPanelThread({
    userId,
    scope,
    directoryId,
    pinnedThreadId,
    initialThread,
  });
  const draft = useAgentComposerDraft({
    userId,
    scope,
    directoryId,
    threadId,
    initialInput,
  });
  const slashMenu = useAgentPromptSlashMenu({
    enabled: !pinnedThreadId,
    value: draft.input,
    setValue: draft.setInput,
    maxLength: 10_000,
    textareaRef,
    picked: draft.picked,
    setPicked: draft.setPicked,
  });
  const {
    data: threadListData,
    isLoading: isThreadListLoading,
    refetch: refetchThreads,
  } = useListAgentThreadsQuery({}, { skip: Boolean(pinnedThreadId) });
  const {
    entries,
    threadData,
    threadError,
    isThreadLoading,
    isThreadFetching,
    turn,
    isWorking,
  } = useAgentConversation({ threadId, pendingTurn });
  const activePromptContext = contextDismissed
    ? undefined
    : locationContext?.promptContext;
  const rootRef = useRef<HTMLElement | null>(null);
  // Chat counts as study time: input inside the panel, and while a reply streams.
  useStudyActivity(agentStudyContext(activePromptContext), {
    target: rootRef,
    holdWhile: isWorking,
  });
  const clearPendingTurn = useCallback(
    (turnId: string) =>
      setPendingTurn((current) =>
        current?.turnId === turnId ? null : current,
      ),
    [],
  );

  useAgentPanelEffects({
    scope,
    directoryId,
    threadId,
    threadData,
    threadError,
    isThreadFetching,
    turn,
    entries,
    pendingTurn,
    scrollRef,
    selectThread,
    clearPendingTurn,
    onMutated,
  });
  const handlers = useAgentPanelHandlers({
    scope,
    directoryId,
    threadId,
    activePromptContext,
    turn,
    isWorking,
    selectThread,
    rememberThread,
    setPendingTurn,
    setInput: draft.setInput,
    setAgentPrompt: draft.setPicked,
    restoreSendDraft: draft.restoreSendDraft,
    promoteDraft: draft.promoteDraft,
    clearRetriedDraft: draft.clearRetriedDraft,
    setError,
  });

  const handleDeleteProposalConfirmed = useCallback(
    (entryId: string, proposal: AgentProposedDelete) => {
      setConfirmedDeleteKeys((current) =>
        new Set(current).add(deleteProposalKey(entryId, proposal)),
      );
      onMutated?.();
    },
    [onMutated],
  );
  const visibleThreads = useMemo(
    () =>
      (threadListData?.threads ?? []).filter((thread) =>
        scope === 'directory'
          ? thread.scope === 'directory' && thread.directoryId === directoryId
          : thread.scope === 'workspace',
      ),
    [directoryId, scope, threadListData?.threads],
  );
  const pageWideStyle = isOverlay
    ? {
        top: (isAppFullscreen ? 0 : 48) + (isMobile ? 0 : 16),
        left:
          (!isMobile && !isAppFullscreen ? (sidebarIsOpen ? 220 : 64) : 0) +
          (isMobile ? 0 : 16),
        right: isMobile ? 0 : 16,
        bottom: keyboardInset + (isMobile ? 0 : 16),
      }
    : undefined;
  const openQuestions = useMemo(
    () => findOpenAgentQuestions(entries),
    [entries],
  );
  const visibleQuestions =
    openQuestions?.entryId !== dismissedQuestionsId ? openQuestions : null;
  const loadingThread = Boolean(
    threadId &&
      entries.length === 0 &&
      !isAgentThreadMissingError(threadError) &&
      (isThreadLoading ||
        isThreadFetching ||
        threadData?.thread.id === threadId),
  );
  const failedThread = Boolean(
    threadError && !isAgentThreadMissingError(threadError),
  );
  const showWelcome = !entries.length && !loadingThread && !failedThread;
  const canStop =
    Boolean(turn) &&
    isWorking &&
    !turn?.cancelRequested &&
    !handlers.isStopping;
  const handleSend = () => {
    if (loadingThread || failedThread || draft.input.length > 10_000) return;
    void handlers.handleSend(draft.input, {
      agentPrompt: slashMenu.picked ?? undefined,
      libraryChangeApprovals: visibleQuestions?.libraryChangeApprovals,
    });
  };
  const insertSuggestedRequest = (sentence: string) => {
    draft.insertSuggestedRequest(sentence);
    textareaRef.current?.focus();
  };
  const composer = (
    <AgentComposer
      input={draft.input}
      menu={slashMenu}
      textareaRef={textareaRef}
      locationContext={locationContext}
      contextDismissed={contextDismissed}
      onRemoveContext={() => setContextDismissed(true)}
      onRestoreContext={() => setContextDismissed(false)}
      onSend={handleSend}
      onStop={() => void handlers.handleStop()}
      isWorking={isWorking}
      canStop={canStop}
      canSend={!loadingThread && !failedThread}
      isStopping={handlers.isStopping}
      promptsEnabled={!pinnedThreadId}
      libraryProposalsEnabled={!pinnedThreadId}
      answeringQuestion={Boolean(visibleQuestions)}
    />
  );

  return (
    <section
      ref={rootRef}
      data-study-panel
      className={cn(
        'agent-panel flex min-h-0 flex-col overflow-hidden border border-border bg-background text-foreground',
        isOverlay
          ? 'fixed z-50 rounded-none shadow-2xl md:rounded-xl'
          : 'h-[800px] rounded-xl',
        className,
      )}
      style={pageWideStyle}
      aria-label="Workspace agent"
    >
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles
            size={18}
            className="shrink-0 text-primary"
            aria-hidden="true"
          />
          <h2 className="truncate text-sm font-semibold sm:text-base">
            Workspace agent
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!pinnedThreadId ? (
            <AgentThreadHistoryMenu
              threads={visibleThreads}
              activeThreadId={threadId}
              onOpen={() => void refetchThreads()}
              isLoading={isThreadListLoading}
              onSelectThread={(id) => {
                slashMenu.handleDismiss();
                handlers.handleSelectThread(id);
              }}
              onNewChat={() => {
                slashMenu.handleDismiss();
                draft.resetNewDraft();
                setContextDismissed(false);
                handlers.handleNewChat();
              }}
            />
          ) : null}
          {onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground"
              onClick={onClose}
              aria-label="Close workspace agent"
              title="Close workspace agent"
            >
              <X size={17} />
            </Button>
          ) : null}
        </div>
      </header>
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          showWelcome && 'overflow-y-auto overscroll-contain',
        )}
      >
        <div className={cn('min-h-6 flex-1', !showWelcome && 'hidden')} />
        <div hidden={!showWelcome} className="shrink-0">
          <Sparkles
            size={29}
            className="mx-auto mb-5 block text-primary/80"
            aria-hidden="true"
          />
          <h3 className="mx-auto mb-5 max-w-[700px] px-5 text-center text-[27px] font-medium leading-tight tracking-tight sm:text-[33px]">
            What would you like to work on?
          </h3>
        </div>
        <div
          className={cn(
            'min-h-0 flex-1 overflow-y-auto overscroll-contain',
            showWelcome && 'hidden',
          )}
          data-agent-scroll
          role="log"
          aria-label="Conversation"
        >
          <div className="mx-auto w-full max-w-[812px] space-y-7 px-4 pb-5 pt-3 sm:px-6">
            {loadingThread ? (
              <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <Spinner size="xs" /> Loading conversation…
              </div>
            ) : null}
            {failedThread ? (
              <p
                role="alert"
                className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
              >
                Couldn’t load this conversation. Try reopening it from History.
              </p>
            ) : null}
            {entries.map((entry) => (
              <div key={entry.id}>
                <AgentChatMessage
                  threadId={threadId ?? ''}
                  entry={entry}
                  proposedDeletes={entry.proposedDeletes.filter(
                    (proposal) =>
                      !confirmedDeleteKeys.has(
                        deleteProposalKey(entry.id, proposal),
                      ),
                  )}
                  onDeleteConfirmed={(proposal) =>
                    handleDeleteProposalConfirmed(entry.id, proposal)
                  }
                  onReviseProposal={() =>
                    insertSuggestedRequest(
                      'Please revise the library-change proposal above.',
                    )
                  }
                  onRefreshProposal={() =>
                    insertSuggestedRequest(
                      'Prepare a fresh library-change proposal.',
                    )
                  }
                  onRetryArtifact={(item) =>
                    insertSuggestedRequest(
                      `Help me retry generation of "${item.title}" (type: ${item.itemType}, ID: ${item.id}) using its original source documents. Verify its status and what already completed first.`,
                    )
                  }
                  onRecoverResponse={() =>
                    insertSuggestedRequest(
                      'Continue the request above. Verify what already completed before retrying any work.',
                    )
                  }
                />
                {visibleQuestions?.entryId === entry.id ? (
                  <AgentQuestionCard
                    key={visibleQuestions.entryId}
                    questions={visibleQuestions.questions}
                    disabled={isWorking}
                    onSubmit={(message) =>
                      void handlers.handleSend(message, {
                        fromQuestionCard: true,
                        libraryChangeApprovals:
                          visibleQuestions.libraryChangeApprovals,
                      })
                    }
                    onDismiss={() =>
                      setDismissedQuestionsId(visibleQuestions.entryId)
                    }
                  />
                ) : null}
              </div>
            ))}
            <div ref={scrollRef} />
          </div>
        </div>
        {error ? (
          <div
            role="alert"
            className="mx-auto w-full max-w-[812px] px-4 pt-2 text-sm text-destructive sm:px-6"
          >
            {error}
            {handlers.hasFailedSend ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ml-2"
                disabled={isWorking}
                onClick={handlers.handleRetrySend}
              >
                Retry message
              </Button>
            ) : null}
          </div>
        ) : null}
        {composer}
        {showWelcome && !pinnedThreadId ? (
          <div className="mx-auto mt-3 flex max-w-[780px] flex-wrap justify-center gap-2 px-4 pb-3">
            {slashMenu.defaultShortcuts.map((prompt, index) => {
              const Icon =
                [FileText, ListChecks, FolderTree][index] ?? Sparkles;
              return (
                <Button
                  key={`${prompt.source}-${prompt.id}`}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-auto gap-2 rounded-xl bg-transparent px-3 py-2.5 text-xs font-normal text-muted-foreground hover:border-primary/50 hover:bg-primary/10"
                  onClick={() => slashMenu.handlePick(prompt)}
                >
                  <Icon
                    size={14}
                    className="text-primary/80"
                    aria-hidden="true"
                  />
                  {prompt.name}
                </Button>
              );
            })}
          </div>
        ) : null}
        <div
          className={cn('min-h-8 flex-1 sm:min-h-14', !showWelcome && 'hidden')}
        />
      </div>
    </section>
  );
};

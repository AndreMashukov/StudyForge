import { useId, useLayoutEffect } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ArrowUp, Sparkles, Square } from 'lucide-react';
import { Button } from '../ui/Button';
import { Textarea } from '../ui/Textarea';
import { AgentContextPill, AgentRestoreContextPill } from './AgentContextPill';
import { AgentPromptChip } from './AgentPromptChip';
import { AgentPromptMenu } from './AgentPromptMenu';
import type { IAgentComposer } from './IAgentComposer';

export const AgentComposer = ({
  input,
  menu,
  textareaRef,
  locationContext,
  contextDismissed,
  onRemoveContext,
  onRestoreContext,
  onSend,
  onStop,
  isWorking,
  canStop,
  canSend,
  isStopping,
  promptsEnabled,
  libraryProposalsEnabled,
  answeringQuestion,
}: IAgentComposer) => {
  const inputId = useId();
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(160, Math.max(48, textarea.scrollHeight))}px`;
  }, [input, textareaRef]);

  return (
    <div className="mx-auto w-full shrink-0 max-w-[812px] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pb-4">
      <Popover.Root
        open={menu.isOpen}
        onOpenChange={(open) =>
          open ? menu.handleOpen() : menu.handleDismiss()
        }
      >
        <Popover.Anchor asChild>
          <form
            className="relative rounded-3xl border border-border bg-muted px-3 pb-3 pt-3 shadow-sm focus-within:border-primary/50 sm:px-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!isWorking && !menu.isOpen) onSend();
            }}
          >
            {locationContext || menu.picked ? (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {locationContext && !contextDismissed ? (
                  <AgentContextPill
                    locationContext={locationContext}
                    onRemove={onRemoveContext}
                  />
                ) : null}
                {locationContext && contextDismissed ? (
                  <AgentRestoreContextPill onRestore={onRestoreContext} />
                ) : null}
                {menu.picked ? (
                  <AgentPromptChip
                    name={menu.picked.name}
                    onRemove={() => menu.setPicked(null)}
                  />
                ) : null}
              </div>
            ) : null}
            <label className="sr-only" htmlFor={inputId}>
              Message the workspace agent
            </label>
            <Textarea
              id={inputId}
              ref={textareaRef}
              value={input}
              rows={2}
              maxLength={10_000}
              className="min-h-12 resize-none rounded-none border-0 bg-transparent px-1 py-1 text-base leading-relaxed shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
              onChange={menu.handleChange}
              onSelect={menu.handleSelect}
              onKeyDown={(event) => {
                if (menu.handleKeyDown(event)) return;
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  if (!isWorking && !menu.isOpen) onSend();
                }
              }}
              aria-expanded={menu.isOpen}
              aria-autocomplete="list"
              placeholder={
                isWorking
                  ? 'Draft your next message…'
                  : menu.picked
                    ? 'Add details for this prompt (optional)…'
                    : answeringQuestion
                      ? 'Or reply in your own words…'
                      : 'Ask anything, or type / for prompts'
              }
            />
            <div className="mt-2 flex items-center gap-2">
              {promptsEnabled ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-agent-prompt-trigger
                  className="h-8 gap-2 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={menu.isOpen ? menu.handleDismiss : menu.handleOpen}
                  aria-expanded={menu.isOpen}
                >
                  <Sparkles size={15} aria-hidden="true" /> Prompts{' '}
                  <kbd className="rounded border border-border px-1 text-[10px]">
                    /
                  </kbd>
                </Button>
              ) : null}
              {input.length > 9000 ? (
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {input.length} / 10000
                </span>
              ) : null}
              {isWorking ? (
                <Button
                  type="button"
                  size="icon"
                  className="ml-auto h-9 w-9 rounded-full"
                  disabled={!canStop || isStopping}
                  onClick={onStop}
                  aria-label={
                    isStopping ? 'Stopping response' : 'Stop response'
                  }
                  title="Stop response"
                >
                  <Square size={15} aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon"
                  className="ml-auto h-9 w-9 rounded-full"
                  disabled={
                    !canSend ||
                    input.length > 10_000 ||
                    (!input.trim() && !menu.picked)
                  }
                  aria-label="Send message"
                  title="Send message"
                >
                  <ArrowUp size={20} aria-hidden="true" />
                </Button>
              )}
            </div>
          </form>
        </Popover.Anchor>
        <AgentPromptMenu menu={menu} textareaRef={textareaRef} />
      </Popover.Root>
      {isWorking || libraryProposalsEnabled ? (
        <p className="mt-2 text-center text-[10px] leading-relaxed text-muted-foreground">
          {isWorking
            ? 'Draft freely. Send your next message when this response finishes.'
            : 'Library changes wait for your approval.'}
        </p>
      ) : null}
    </div>
  );
};

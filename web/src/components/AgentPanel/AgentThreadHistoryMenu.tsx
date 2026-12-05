import { useId, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Check, History, Search, SquarePen, X } from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Spinner } from '../ui/Spinner';
import { agentHistoryDateGroup } from '../../utils/dateUtils';
import { cn } from '../../lib/utils';
import type { IAgentThreadHistoryMenu } from './IAgentThreadHistoryMenu';

export const AgentThreadHistoryMenu = ({
  threads,
  activeThreadId,
  isLoading = false,
  disabled = false,
  onSelectThread,
  onNewChat,
  onOpen,
}: IAgentThreadHistoryMenu) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputId = useId();
  const matches = threads.filter((thread) =>
    thread.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8 text-muted-foreground"
        onClick={onNewChat}
        disabled={disabled}
        aria-label="New chat"
        title="New chat"
      >
        <SquarePen size={17} />
      </Button>
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) onOpen?.();
          if (!next) setQuery('');
        }}
      >
        <Popover.Trigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground"
            disabled={disabled}
            aria-label="Chat history"
            title="Chat history"
          >
            <History size={17} />
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={8}
            collisionPadding={12}
            onEscapeKeyDown={(event) => event.stopPropagation()}
            className="agent-surface z-[1200] flex max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border border-border bg-card p-2 text-foreground shadow-2xl outline-none"
            aria-label="Chat history"
          >
            <div className="flex items-center justify-between px-2 pb-2 text-sm font-medium">
              Chat history
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label="Close history"
                onClick={() => setOpen(false)}
              >
                <X size={15} />
              </Button>
            </div>
            <div className="relative mx-1 mb-2">
              <Search
                size={15}
                className="absolute left-3 top-2.5 text-muted-foreground"
                aria-hidden="true"
              />
              <label className="sr-only" htmlFor={inputId}>
                Search conversations
              </label>
              <Input
                id={inputId}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search conversations…"
                className="h-9 pl-9 text-sm"
              />
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain">
              {isLoading ? (
                <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                  <Spinner size="xs" /> Loading conversations…
                </div>
              ) : matches.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  {query
                    ? 'No conversations match your search.'
                    : 'No saved conversations yet.'}
                </p>
              ) : (
                ['Today', 'Yesterday', 'Earlier'].map((group) => {
                  const items = matches.filter(
                    (thread) =>
                      agentHistoryDateGroup(
                        thread.lastMessageAt ?? thread.updatedAt,
                      ) === group,
                  );
                  if (!items.length) return null;
                  return (
                    <section key={group} aria-label={group}>
                      <h3 className="px-2 pb-1 pt-3 text-[10px] uppercase tracking-wider text-muted-foreground">
                        {group}
                      </h3>
                      {items.map((thread) => (
                        <button
                          key={thread.id}
                          type="button"
                          aria-current={
                            thread.id === activeThreadId ? 'true' : undefined
                          }
                          className={cn(
                            'flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-primary/10 focus-visible:bg-primary/10',
                            thread.id === activeThreadId && 'bg-primary/10',
                          )}
                          onClick={() => {
                            onSelectThread(thread.id);
                            setOpen(false);
                            setQuery('');
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {thread.title || 'Untitled chat'}
                          </span>
                          {thread.id === activeThreadId ? (
                            <Check
                              size={13}
                              className="shrink-0 text-primary"
                            />
                          ) : null}
                        </button>
                      ))}
                    </section>
                  );
                })
              )}
            </div>
            <button
              type="button"
              className="mt-2 flex shrink-0 items-center gap-2 border-t border-border px-2 pb-1 pt-3 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                onNewChat();
                setOpen(false);
                setQuery('');
              }}
            >
              <SquarePen size={14} /> New chat
            </button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
};

import { useId, useRef, type RefObject } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Link } from 'react-router-dom';
import { CopyPlus, Search, Settings2, Sparkles, X } from 'lucide-react';
import type { IAgentPromptMenuItem } from '@shared-types';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { cn } from '../../lib/utils';
import type { IAgentPromptSlashMenu } from './hooks/useAgentPromptSlashMenu';

export const AGENT_PROMPTS_MANAGE_PATH = '/rules?type=agent';

interface IAgentPromptMenu {
  menu: IAgentPromptSlashMenu;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

export const AgentPromptMenu = ({ menu, textareaRef }: IAgentPromptMenu) => {
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const hasItems = menu.own.length + menu.suggested.length > 0;
  function renderRow(item: IAgentPromptMenuItem, index: number) {
    return (
      <li
        key={`${item.source}-${item.id}`}
        role="presentation"
        className="flex items-center gap-1"
      >
        <button
          type="button"
          role="option"
          aria-selected={menu.activeIndex === index}
          className={cn(
            'flex min-w-0 flex-1 items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-primary/10 focus-visible:bg-primary/10',
            menu.activeIndex === index && 'bg-primary/10',
          )}
          onMouseEnter={() => menu.setActiveIndex(index)}
          onFocus={() => menu.setActiveIndex(index)}
          onClick={() => menu.handlePick(item)}
        >
          <Sparkles
            size={15}
            className="mt-0.5 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span className="min-w-0">
            <span className="block break-words text-sm font-medium">
              {item.name}
            </span>
            {item.description ? (
              <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                {item.description}
              </span>
            ) : null}
          </span>
        </button>
        {item.source === 'blueprint' ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 text-muted-foreground"
            title={`Save a copy of ${item.name}`}
            aria-label={`Save a copy of ${item.name}`}
            disabled={menu.savingCopyId === item.id}
            onClick={() => void menu.handleSaveCopy(item)}
          >
            {menu.savingCopyId === item.id ? (
              <Spinner size="xs" />
            ) : (
              <CopyPlus size={14} aria-hidden="true" />
            )}
          </Button>
        ) : null}
      </li>
    );
  }
  return (
    <Popover.Portal>
      <Popover.Content
        side="top"
        align="start"
        sideOffset={10}
        collisionPadding={12}
        className="agent-surface z-[1200] flex max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] min-w-[min(20rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border border-border bg-card p-1.5 text-foreground shadow-2xl outline-none sm:min-w-[min(32rem,calc(100vw-2rem))]"
        aria-label="Prompts"
        onEscapeKeyDown={(event) => {
          event.stopPropagation();
          menu.handleDismiss();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!menu.fromSlash) searchRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          textareaRef.current?.focus({ preventScroll: true });
        }}
        onInteractOutside={(event) => {
          const target = event.target;
          if (
            target instanceof Element &&
            ((target === textareaRef.current && menu.fromSlash) ||
              target.closest('[data-agent-prompt-trigger]'))
          )
            event.preventDefault();
        }}
      >
        <div className="flex items-center justify-between px-2 pb-1 pt-1 text-sm font-medium">
          Prompts
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label="Close prompts"
            onClick={menu.handleDismiss}
          >
            <X size={15} />
          </Button>
        </div>
        {!menu.fromSlash ? (
          <div className="relative mx-1 mb-2">
            <Search
              size={15}
              className="absolute left-3 top-2.5 text-muted-foreground"
              aria-hidden="true"
            />
            <label className="sr-only" htmlFor={searchId}>
              Search prompts
            </label>
            <Input
              id={searchId}
              ref={searchRef}
              value={menu.query}
              onChange={(event) => menu.setQuery(event.target.value)}
              onKeyDown={menu.handleMenuKeyDown}
              placeholder="Search prompts…"
              className="h-9 pl-9 text-sm"
            />
          </div>
        ) : null}
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {menu.isLoading && !hasItems ? (
            <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
              <Spinner size="xs" /> Loading prompts…
            </div>
          ) : !hasItems ? (
            <p className="p-3 text-sm text-muted-foreground">
              {menu.query
                ? 'No prompts match your search.'
                : 'No prompts available. Create one in Prompts.'}
            </p>
          ) : (
            <ul role="listbox" aria-label="Available prompts">
              {menu.own.length ? (
                <li
                  role="presentation"
                  className="px-3 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground"
                >
                  Your prompts
                </li>
              ) : null}
              {menu.own.map((item, index) => renderRow(item, index))}
              {menu.suggested.length ? (
                <li
                  role="presentation"
                  className="px-3 pb-1 pt-3 text-[10px] uppercase tracking-wider text-muted-foreground"
                >
                  Default prompts
                </li>
              ) : null}
              {menu.suggested.map((item, index) =>
                renderRow(item, index + menu.own.length),
              )}
            </ul>
          )}
        </div>
        <Link
          to={AGENT_PROMPTS_MANAGE_PATH}
          className="mt-1 flex shrink-0 items-center gap-2 border-t border-border px-3 py-2.5 text-xs text-muted-foreground hover:text-foreground"
          onClick={menu.handleDismiss}
        >
          <Settings2 size={14} /> Manage prompts
        </Link>
      </Popover.Content>
    </Popover.Portal>
  );
};

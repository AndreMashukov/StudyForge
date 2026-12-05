import { skipToken } from '@reduxjs/toolkit/query';
import { Link } from 'react-router-dom';
import { ExternalLink, FileText, Folder, ListChecks } from 'lucide-react';
import {
  AGENT_LIBRARY_ITEM_LABELS,
  type AgentReferencedItem,
  type AgentReferencedItemType,
} from '@shared-types';
import { useAuth } from '../../contexts/AuthContext';
import { useGetAgentGenerationStatusQuery } from '../../store/api/AgentThread';
import { buildDirectoryPathWithOptionalName } from '../../utils/directoryUrl';
import { Button } from '../ui/Button';
import { cn } from '../../lib/utils';

interface IAgentReferencedItemCard {
  item: AgentReferencedItem;
  onRetry?: (item: AgentReferencedItem) => void;
}

const ROUTES: Record<AgentReferencedItemType, string> = {
  directory: '/directory',
  document: '/document',
  quiz: '/quiz',
  flashcard: '/flashcards',
  slideDeck: '/slides',
  diagramQuiz: '/diagram-quiz',
  sequenceQuiz: '/sequence-quiz',
  matchQuiz: '/match-quiz',
};

export const AgentReferencedItemCard = ({
  item,
  onRetry,
}: IAgentReferencedItemCard) => {
  const { user } = useAuth();
  const { data, isError } = useGetAgentGenerationStatusQuery(
    user && item.itemType !== 'directory'
      ? { userId: user.uid, itemType: item.itemType, id: item.id }
      : skipToken,
  );
  const title =
    data?.title?.trim() ||
    item.title.trim() ||
    AGENT_LIBRARY_ITEM_LABELS[item.itemType];
  const isDirectory = item.itemType === 'directory';
  const status = isDirectory
    ? 'Ready'
    : isError
      ? 'Status unavailable'
      : (data?.status ?? 'Checking status…');
  const ready = status === 'Ready';
  const failed = status === 'Generation failed';
  const Icon = isDirectory
    ? Folder
    : item.itemType === 'document'
      ? FileText
      : ListChecks;
  const path = isDirectory
    ? buildDirectoryPathWithOptionalName(item.id, item.title)
    : `${ROUTES[item.itemType]}/${encodeURIComponent(item.id)}${item.directoryId ? `?directoryId=${encodeURIComponent(item.directoryId)}` : ''}`;
  return (
    <section
      className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4"
      aria-label={`${AGENT_LIBRARY_ITEM_LABELS[item.itemType]} result`}
    >
      <span className="rounded-lg bg-primary/10 p-2.5 text-primary">
        <Icon size={19} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h4 className="break-words text-sm font-medium">{title}</h4>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {AGENT_LIBRARY_ITEM_LABELS[item.itemType]}
        </p>
        <p
          role="status"
          className={cn(
            'mt-1 text-xs',
            failed
              ? 'text-destructive'
              : ready
                ? 'text-accent'
                : 'text-muted-foreground',
          )}
        >
          {status}
        </p>
        {failed && data?.error ? (
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {data.error}
          </p>
        ) : null}
      </div>
      {ready ? (
        <Button asChild size="sm" className="gap-1.5">
          <Link to={path}>
            Open <ExternalLink size={13} />
          </Link>
        </Button>
      ) : failed && onRetry ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onRetry({ ...item, title })}
        >
          Ask to retry
        </Button>
      ) : null}
    </section>
  );
};

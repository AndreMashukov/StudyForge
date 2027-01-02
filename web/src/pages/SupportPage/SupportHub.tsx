import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Page } from '../../components/Page';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Label } from '../../components/ui/Label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { SupportAttachmentPicker } from './SupportAttachments';
import { validateSupportImages } from './supportAttachmentStorage';
import { useAuth } from '../../contexts/AuthContext';
import { Badge } from '../../components/ui/Badge';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/Tabs';
import { useSupportUnread } from '../../hooks/useSupportUnread';
import { cn } from '../../lib/utils';
import {
  formatSupportCategory,
  formatSupportWhen,
  ticketSortTimestamp,
} from './supportFormat';
import { formatUnreadBadge } from './supportUnread';
import {
  submitCreateTicket,
  submitSupportCommand,
  type SupportCategory,
} from './supportFirestore';

type SupportListTab = 'tickets' | 'help';

const UnreadBadge: React.FC<{
  count: number;
  label: string;
  className?: string;
}> = ({ count, label, className }) => {
  const text = formatUnreadBadge(count);
  if (!text) {
    return null;
  }
  return (
    <Badge
      className={cn('h-5 min-w-5 justify-center px-1.5 text-xs', className)}
      aria-label={`${count} unread ${label}`}
      data-testid="support-unread-badge"
    >
      {text}
    </Badge>
  );
};

type SupportHubProps = {
  children?: React.ReactNode;
  selectedAskId?: string | null;
  selectedTicketId?: string | null;
};

export const SupportHub: React.FC<SupportHubProps> = ({
  children,
  selectedAskId = null,
  selectedTicketId = null,
}) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [category, setCategory] = useState<SupportCategory>('how_it_works');
  const [queryText, setQueryText] = useState('');
  const [url, setUrl] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    tickets,
    askHistory,
    ticketUnread,
    askUnread,
    ticketUnreadTotal,
    askUnreadTotal,
  } = useSupportUnread();
  const [tab, setTab] = useState<SupportListTab>(
    selectedAskId ? 'help' : 'tickets',
  );

  useEffect(() => {
    if (selectedAskId) {
      setTab('help');
    } else if (selectedTicketId) {
      setTab('tickets');
    }
  }, [selectedAskId, selectedTicketId]);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user?.uid || !user.email) {
      return;
    }
    const text = queryText.trim();
    if (!text) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (category === 'how_it_works') {
        const commandId = await submitSupportCommand({
          type: 'AskHowItWorks',
          userId: user.uid,
          userEmail: user.email,
          payload: { query: text },
        });
        setQueryText('');
        navigate(`/support/question/${commandId}`);
        return;
      }
      const ticketId = await submitCreateTicket({
        userId: user.uid,
        userEmail: user.email,
        files,
        payload: {
          category,
          query: text,
          ...(url.trim() ? { url: url.trim() } : {}),
        },
      });
      setQueryText('');
      setUrl('');
      setFiles([]);
      navigate(`/support/${ticketId}`, { state: { justCreated: true } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit');
    } finally {
      setPending(false);
    }
  };

  return (
    <Page showSidebar={true}>
      <div className="mx-auto grid max-w-6xl gap-8 px-4 pt-6 pb-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="min-w-0 space-y-8">
          <div>
            <h1 className="font-heading text-2xl font-bold text-foreground">
              Support
            </h1>
            <p className="mt-1 text-muted-foreground">
              Ask how StudyForge works, or file a bug or billing ticket.
              Anonymous tickets are not allowed.
            </p>
          </div>

          <form
            className="space-y-4"
            onSubmit={onSubmit}
            onPaste={(event) => {
              if (
                category === 'how_it_works' ||
                pending ||
                !event.clipboardData.files.length
              )
                return;
              event.preventDefault();
              try {
                const next = [
                  ...files,
                  ...Array.from(event.clipboardData.files),
                ];
                validateSupportImages(next);
                setFiles(next);
                setError(null);
              } catch (err) {
                setError(
                  err instanceof Error
                    ? err.message
                    : 'Could not attach images.',
                );
              }
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="support-category">Category</Label>
              <Select
                value={category}
                disabled={pending}
                onValueChange={(value) => {
                  setCategory(value as SupportCategory);
                  if (value === 'how_it_works') setFiles([]);
                }}
              >
                <SelectTrigger
                  id="support-category"
                  aria-label="Category"
                  data-testid="support-category"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="how_it_works">How it works</SelectItem>
                  <SelectItem value="bug">Bug</SelectItem>
                  <SelectItem value="billing">Billing</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Textarea
              id="support-query"
              label="Question or report"
              value={queryText}
              onChange={(change) => setQueryText(change.target.value)}
              required
              className="min-h-28"
              data-testid="support-query"
            />
            {category !== 'how_it_works' ? (
              <div className="space-y-2">
                <Label htmlFor="support-url">Page URL (optional)</Label>
                <Input
                  id="support-url"
                  value={url}
                  onChange={(change) => setUrl(change.target.value)}
                  data-testid="support-url"
                />
              </div>
            ) : null}
            {category !== 'how_it_works' && (
              <SupportAttachmentPicker
                files={files}
                onChange={setFiles}
                disabled={pending}
                billing={category === 'billing'}
              />
            )}
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button
              type="submit"
              disabled={pending}
              data-testid="support-submit"
            >
              {pending
                ? 'Submitting…'
                : category === 'how_it_works'
                  ? 'Ask'
                  : 'Create ticket'}
            </Button>
          </form>

          {children}
        </div>

        <aside className="min-w-0">
          <Tabs
            value={tab}
            onValueChange={(value) =>
              setTab(value === 'help' ? 'help' : 'tickets')
            }
            className="space-y-4"
          >
            <TabsList className="w-full">
              <TabsTrigger value="tickets" className="flex-1">
                My tickets
                <UnreadBadge
                  count={ticketUnreadTotal}
                  label="ticket messages"
                  className="ml-2"
                />
              </TabsTrigger>
              <TabsTrigger value="help" className="flex-1">
                Recent help
                <UnreadBadge
                  count={askUnreadTotal}
                  label="help replies"
                  className="ml-2"
                />
              </TabsTrigger>
            </TabsList>

            <TabsContent value="tickets" className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Sorted by latest activity. Open a ticket to see the full thread.
              </p>
              {tickets.length === 0 ? (
                <p className="text-muted-foreground">No tickets yet.</p>
              ) : (
                <ul className="space-y-3" data-testid="support-ticket-list">
                  {tickets.map((ticket) => {
                    const activityAt = ticketSortTimestamp(
                      ticket.updatedAt,
                      ticket.createdAt,
                    );
                    const preview =
                      ticket.lastMessagePreview?.trim() ||
                      ticket.title?.trim() ||
                      'No messages yet';
                    const isOpen = ticket.status === 'open';
                    const selected = ticket.id === selectedTicketId;
                    const unread = ticketUnread[ticket.id] ?? 0;
                    return (
                      <li key={ticket.id}>
                        <Link
                          className={cn(
                            'block rounded-lg border p-4 transition-colors hover:bg-muted/40',
                            selected
                              ? 'border-primary bg-muted/40'
                              : 'border-border',
                          )}
                          to={`/support/${ticket.id}`}
                          aria-current={selected ? 'page' : undefined}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={isOpen ? 'default' : 'secondary'}>
                              {ticket.status}
                            </Badge>
                            <Badge variant="outline">
                              {formatSupportCategory(ticket.category)}
                            </Badge>
                            {activityAt ? (
                              <span className="text-xs text-muted-foreground">
                                {formatSupportWhen(activityAt)}
                              </span>
                            ) : null}
                            <UnreadBadge
                              count={unread}
                              label="messages"
                              className="ml-auto"
                            />
                          </div>
                          <p
                            className={cn(
                              'mt-2 text-foreground',
                              unread > 0 ? 'font-semibold' : 'font-medium',
                            )}
                          >
                            {ticket.title}
                          </p>
                          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                            {preview}
                          </p>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </TabsContent>

            <TabsContent value="help" className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Past how-it-works answers from help articles.
              </p>
              {askHistory.length === 0 ? (
                <p className="text-muted-foreground">No help questions yet.</p>
              ) : (
                <ul className="space-y-3" data-testid="support-ask-history">
                  {askHistory.map((item) => {
                    const selected = item.id === selectedAskId;
                    const unread = askUnread[item.id] ?? 0;
                    return (
                      <li key={item.id}>
                        <Link
                          className={cn(
                            'block rounded-lg border p-4 transition-colors hover:bg-muted/40',
                            selected
                              ? 'border-primary bg-muted/40'
                              : 'border-border',
                          )}
                          to={`/support/question/${item.id}`}
                          aria-current={selected ? 'page' : undefined}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline">How it works</Badge>
                            {item.resolution === 'confirmed_helped' ? (
                              <Badge variant="secondary">That helped</Badge>
                            ) : null}
                            {item.createdAt ? (
                              <span className="text-xs text-muted-foreground">
                                {formatSupportWhen(item.createdAt)}
                              </span>
                            ) : null}
                            <UnreadBadge
                              count={unread}
                              label="replies"
                              className="ml-auto"
                            />
                          </div>
                          <p
                            className={cn(
                              'mt-2 text-foreground',
                              unread > 0 ? 'font-semibold' : 'font-medium',
                            )}
                          >
                            {item.query}
                          </p>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </aside>
      </div>
    </Page>
  );
};

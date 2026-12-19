import { useState } from 'react';
import { Link } from 'react-router-dom';
import { NotebookText } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type {
  INotesListRequest,
  INotesScope,
} from '../../services/voiceStudyNotes';
import { useListVoiceStudyNotesQuery } from '../../store/api/Notes/NotesApi';
import { formatDateWithOptions } from '../../utils/dateUtils';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';

interface IVoiceStudyNotesList {
  scope: INotesScope;
}

export function VoiceStudyNotesList({ scope }: IVoiceStudyNotesList) {
  const { user } = useAuth();
  const [previousPages, setPreviousPages] = useState<
    INotesListRequest['after'][]
  >([]);
  const after = previousPages[previousPages.length - 1];
  const { currentData, isFetching, isError, refetch } =
    useListVoiceStudyNotesQuery(
      { userId: user?.uid ?? '', scope, after },
      { skip: !user },
    );

  if (isError) {
    return (
      <div className="flex flex-wrap items-center gap-3 py-3">
        <p role="alert" className="text-sm text-destructive">
          Could not load notes.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={refetch}>
          Try again
        </Button>
      </div>
    );
  }
  if (isFetching && !currentData)
    return <Spinner size="md" className="mx-auto my-8" />;

  const notes = currentData?.notes ?? [];
  const next = currentData?.next;
  return (
    <div className="space-y-4">
      {notes.length ? (
        <ul className="flex flex-col gap-2">
          {notes.map((note) => (
            <li key={note.id}>
              <Link
                to={`/note/${note.id}`}
                state={{ fromSource: scope.field === 'documentId' }}
                className="flex items-center gap-3 rounded-lg border border-border p-3 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <NotebookText
                  size={18}
                  className="shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 break-words">
                  {note.kind === 'scratchPad' ? (
                    <>
                      <span className="block font-medium">
                        Scratch pad: {note.heading}
                      </span>
                      <span className="block text-sm text-muted-foreground">
                        {note.documentTitle}
                      </span>
                    </>
                  ) : (
                    <span className="font-medium">{note.documentTitle}</span>
                  )}
                </span>
                <time
                  className="shrink-0 text-xs text-muted-foreground"
                  dateTime={note.endedAt}
                >
                  {formatDateWithOptions(note.endedAt, 'MMM d, yyyy p')}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-5 text-sm text-muted-foreground">No notes yet.</p>
      )}

      {previousPages.length || next ? (
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Notes pages"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!previousPages.length}
            onClick={() => setPreviousPages((pages) => pages.slice(0, -1))}
          >
            Newer notes
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!next}
            onClick={() => setPreviousPages((pages) => [...pages, next])}
          >
            Older notes
          </Button>
        </div>
      ) : null}
    </div>
  );
}

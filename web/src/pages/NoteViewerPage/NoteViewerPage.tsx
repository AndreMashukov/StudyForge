import { useState } from 'react';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Page } from '../../components/Page';
import { Button } from '../../components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog';
import { Spinner } from '../../components/ui/Spinner';
import { useAuth } from '../../contexts/AuthContext';
import {
  useDeleteVoiceStudyNoteMutation,
  useGetVoiceStudyNoteQuery,
} from '../../store/api/Notes/NotesApi';
import { formatDateWithOptions } from '../../utils/dateUtils';
import { buildDirectoryPathWithOptionalName } from '../../utils/directoryUrl';
import { VoiceStudyTranscript } from './VoiceStudyTranscript';

export function NoteViewerPage() {
  const { noteId = '' } = useParams<{ noteId: string }>();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const request = { userId: user?.uid ?? '', id: noteId };
  const {
    currentData: note,
    isFetching,
    isError,
    refetch,
  } = useGetVoiceStudyNoteQuery(request, {
    skip: !user || !noteId,
  });
  const [
    deleteNote,
    { isLoading: isDeleting, isError: deleteError, reset: resetDelete },
  ] = useDeleteVoiceStudyNoteMutation();
  const sourceLink = note
    ? `/document/${encodeURIComponent(note.documentId)}`
    : '/documents';
  const backLink =
    note?.directoryId && !location.state?.fromSource
      ? buildDirectoryPathWithOptionalName(note.directoryId, undefined, 'notes')
      : note
        ? `${sourceLink}?notes=1`
        : sourceLink;

  const handleDelete = async () => {
    const result = await deleteNote(request);
    if ('data' in result) navigate(backLink, { replace: true });
  };

  return (
    <Page showSidebar={true}>
      <div className="mx-auto min-w-0 max-w-4xl space-y-6">
        <Button asChild variant="ghost" size="sm" className="gap-2">
          <Link to={backLink}>
            <ArrowLeft size={16} aria-hidden="true" /> Back
          </Link>
        </Button>
        {isFetching && !note ? <Spinner size="md" className="mx-auto" /> : null}
        {isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-destructive">
              Could not open this note.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={refetch}>
              Try again
            </Button>
          </div>
        ) : null}
        {note && !isError ? (
          <article className="space-y-6 px-2 pb-16">
            <header className="space-y-3 border-b border-border pb-4">
              <h1 className="break-words text-2xl font-semibold">
                {note.kind === 'scratchPad'
                  ? `Scratch pad: ${note.heading}`
                  : 'Voice Study transcript'}
              </h1>
              <p className="break-words text-sm text-muted-foreground">
                {note.documentTitle} ·{' '}
                <time dateTime={note.endedAt}>
                  {formatDateWithOptions(note.endedAt, 'MMM d, yyyy p')}
                </time>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to={sourceLink}>Open source document</Link>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="gap-1.5"
                  onClick={() => {
                    resetDelete();
                    setDeleteOpen(true);
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" /> Delete note
                </Button>
              </div>
            </header>
            <VoiceStudyTranscript html={note.html} />
          </article>
        ) : null}
        <Dialog
          open={deleteOpen}
          onOpenChange={(open) => !isDeleting && setDeleteOpen(open)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete note?</DialogTitle>
              <DialogDescription>
                {note?.kind === 'scratchPad'
                  ? 'This permanently deletes your saved answers for this scratch pad.'
                  : 'This permanently deletes the saved Voice Study transcript.'}
              </DialogDescription>
            </DialogHeader>
            {deleteError ? (
              <p role="alert" className="text-sm text-destructive">
                Could not delete the note.
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteOpen(false)}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => void handleDelete()}
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting…' : 'Delete note'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </Page>
  );
}

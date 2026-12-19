import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { DirectoryIconSidebar } from '../../pages/DirectoryDetailPage/DirectoryIconSidebar';
import { parseDirectoryTab } from '../../utils/directoryUrl';
import { VoiceStudyNotesList } from './VoiceStudyNotesList';

const useListNotes = vi.hoisted(() => vi.fn());
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'learner' } }),
}));
vi.mock('../../store/api/Notes/NotesApi', () => ({
  useListVoiceStudyNotesQuery: useListNotes,
}));

it('shows the Notes count and links to each transcript in the selected directory', () => {
  useListNotes.mockReturnValue({
    currentData: {
      notes: [
        {
          id: 'call-1',
          documentTitle: 'Cells',
          endedAt: '2026-12-01T05:00:00.000Z',
        },
        {
          id: 'scratch-pad-cells-0',
          kind: 'scratchPad',
          heading: 'Membranes',
          documentTitle: 'Cells',
          endedAt: '2026-12-01T04:00:00.000Z',
        },
      ],
    },
  });
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <DirectoryIconSidebar
        activePanel={parseDirectoryTab('notes')}
        counts={{ notes: 1 }}
        onPanelChange={vi.fn()}
      />
      <VoiceStudyNotesList scope={{ field: 'directoryId', id: 'biology' }} />
    </MemoryRouter>,
  );

  expect(markup).toContain('aria-label="Notes (1)" aria-pressed="true"');
  expect(markup.indexOf('>Artifacts<')).toBeLessThan(markup.indexOf('>Notes<'));
  expect(markup.indexOf('>Notes<')).toBeLessThan(markup.indexOf('>Chats<'));
  expect(markup).toContain('href="/note/call-1"');
  expect(markup).toContain('>Cells<');
  expect(markup).toContain('Scratch pad: Membranes');
  expect(useListNotes).toHaveBeenCalledWith(
    {
      userId: 'learner',
      scope: { field: 'directoryId', id: 'biology' },
      after: undefined,
    },
    { skip: false },
  );
});

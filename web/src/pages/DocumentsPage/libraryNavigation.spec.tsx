/** @vitest-environment jsdom */
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Directory, DirectoryTreeNode } from '@shared-types';
import { useRecordDirectoryVisit } from '../DirectoryDetailPage/hooks/useRecordDirectoryVisit';
import { DocumentsPageProvider } from './context/DocumentsPageProvider';
import { useDocumentsPageContext } from './context/hooks/useDocumentsPageContext';
import { getLibraryDirectoryShortcuts } from '../../utils/libraryDirectoryHistory';

let currentUserId = 'learner';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: currentUserId } }),
}));
vi.mock('react-redux', () => ({ useDispatch: () => vi.fn() }));
vi.mock('./context/hooks/api/useDeleteDocument', () => ({
  useDeleteDocument: () => ({ deleteDocument: vi.fn() }),
}));
vi.mock('./context/hooks/useDocumentsPageEffects', () => ({
  useDocumentsPageEffects: () => undefined,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  currentUserId = 'learner';
  window.localStorage.clear();
});

function createDirectory(
  id: string,
  parentId: string | null = null,
): Directory {
  return {
    id,
    name: id,
    userId: 'learner',
    parentId,
    path: parentId ? `/${parentId}/${id}` : `/${id}`,
    level: parentId ? 1 : 0,
    documentCount: 0,
    childCount: 0,
    quizCount: 0,
    flashcardSetCount: 0,
    slideDeckCount: 0,
    ruleIds: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

interface IVisitTracker {
  routeId: string;
  directory: Directory;
}

function VisitTracker({ routeId, directory }: IVisitTracker) {
  useRecordDirectoryVisit(routeId, directory);
  return null;
}

function TreePreferences() {
  const { treePreferences } = useDocumentsPageContext();

  return (
    <>
      <button
        type="button"
        aria-expanded={!treePreferences.isCollapsed}
        onClick={treePreferences.handleToggleTree}
      >
        Tree
      </button>
      <button
        type="button"
        aria-expanded={treePreferences.expandedDirectoryIds.includes('parent')}
        onClick={() => treePreferences.handleToggleDirectory('parent')}
      >
        Parent
      </button>
    </>
  );
}

function TreeStatus() {
  const { treePreferences } = useDocumentsPageContext();
  return (
    <output>{treePreferences.isCollapsed ? 'Collapsed' : 'Expanded'}</output>
  );
}

describe('Library navigation', () => {
  it('ranks confirmed visits and ignores directory updates and stale query data', () => {
    const parent = createDirectory('parent');
    const child = createDirectory('child', parent.id);
    const tree: DirectoryTreeNode[] = [
      { directory: parent, children: [{ directory: child, children: [] }] },
    ];
    const app = createRoot(document.createElement('div'));
    root = app;

    const renderVisit = (routeId: string, directory: Directory) => {
      act(() =>
        app.render(
          <StrictMode>
            <VisitTracker routeId={routeId} directory={directory} />
          </StrictMode>,
        ),
      );
    };

    renderVisit(parent.id, parent);
    renderVisit(parent.id, { ...parent });
    renderVisit(child.id, parent);
    expect(getLibraryDirectoryShortcuts('learner', tree)).toEqual({
      recent: [parent],
      frequent: [],
    });

    renderVisit(child.id, child);
    renderVisit(parent.id, parent);
    renderVisit(child.id, child);
    expect(getLibraryDirectoryShortcuts('learner', tree)).toEqual({
      recent: [child, parent],
      frequent: [child, parent],
    });
    expect(
      getLibraryDirectoryShortcuts('learner', [
        { directory: parent, children: [] },
      ]),
    ).toEqual({ recent: [parent], frequent: [parent] });
    expect(getLibraryDirectoryShortcuts('other-learner', tree)).toEqual({
      recent: [],
      frequent: [],
    });
  });

  it('shares and restores tree preferences through the provider for each account', () => {
    const container = document.createElement('div');
    const app = createRoot(container);
    root = app;
    const renderTree = (userId: string, key = 'library') => {
      currentUserId = userId;
      act(() =>
        app.render(
          <MemoryRouter
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
            <DocumentsPageProvider key={key}>
              <TreePreferences />
              <TreeStatus />
            </DocumentsPageProvider>
          </MemoryRouter>,
        ),
      );
    };
    const expansions = () =>
      Array.from(container.querySelectorAll('button'), (button) =>
        button.getAttribute('aria-expanded'),
      );

    renderTree('learner', 'initial');
    expect(expansions()).toEqual(['true', 'false']);
    act(() => container.querySelectorAll('button')[1].click());
    act(() => container.querySelectorAll('button')[0].click());
    expect(container.querySelector('output')?.textContent).toBe('Collapsed');

    renderTree('learner');
    expect(expansions()).toEqual(['false', 'true']);
    act(() => container.querySelectorAll('button')[0].click());
    expect(expansions()).toEqual(['true', 'true']);

    renderTree('other-learner');
    expect(expansions()).toEqual(['true', 'false']);
    renderTree('learner');
    expect(expansions()).toEqual(['true', 'true']);
  });
});

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useLocation, useNavigate, useParams, Link, useSearchParams } from 'react-router-dom';
import { setSelectedDirectory } from '../../store/slices/directorySlice';
import {
  buildChildDirectoryNavigationState,
  DIRECTORY_DOCUMENTS_BACK_TARGET,
  resolveDirectoryBackTarget,
  resolveParentBackState,
} from '../../utils/directoryNavigationState';
import {
  useGetDirectoryContentsWithArtifactSummariesQuery,
  useGetDirectoryAncestorsQuery,
} from '../../store/api/Directory/DirectoryApi';
import { useGetDirectoryRulesQuery } from '../../store/api/Rules/rulesApi';
import { useListDirectoryAgentThreadsQuery } from '../../store/api/AgentThread';
import { useListVoiceStudyNotesQuery } from '../../store/api/Notes/NotesApi';
import { useAuth } from '../../contexts/AuthContext';
import { VoiceStudyNotesList } from '../../components/VoiceStudyNotesList';
import type { INotesScope } from '../../services/voiceStudyNotes';
import { Page } from '../../components/Page';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/ui/DropdownMenu';
import {
  ArrowDownAZ,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderPlus,
  MoreVertical,
  Pencil,
  Trash2,
  Shield,
} from 'lucide-react';
import { DocumentEnhanced, Directory, hasManualFolderOrder } from '@shared-types';
import { ICON_MAP } from '../DocumentsPage/DocumentsPageContainer/folderConstants';
import { CreateDirectoryDialog } from '../DocumentsPage/DocumentsPageContainer/CreateDirectoryDialog';
import { EditDirectoryDialog } from '../DocumentsPage/DocumentsPageContainer/EditDirectoryDialog';
import { DeleteDirectoryDialog } from '../DocumentsPage/DocumentsPageContainer/DeleteDirectoryDialog';
import { MoveDirectoryDialog } from '../DocumentsPage/DocumentsPageContainer/MoveDirectoryDialog';
import { SortableFolderGrid } from '../DocumentsPage/DocumentsPageContainer/SortableFolderGrid';
import { useFolderOrderHandlers } from '../DocumentsPage/context/hooks/useFolderOrderHandlers';
import { useIsMobile } from '../../hooks/useIsMobile';
import { DeleteDocumentDialog } from './DeleteDocumentDialog';
import { MoveDocumentDialog } from './MoveDocumentDialog';
import { DeleteArtifactDialog, ArtifactToDelete } from './DeleteArtifactDialog';
import { DirectoryIconSidebar, PanelType } from './DirectoryIconSidebar';
import { SourcesPanel } from './SourcesPanel';
import { ArtifactsPanel } from './ArtifactsPanel';
import { ChatsPanel } from './ChatsPanel';
import { Spinner } from '../../components/ui/Spinner';
import { DirectoryRulesPageProvider } from '../DirectoryRulesPage/context/DirectoryRulesPageProvider';
import { DirectoryRulesPageContainer } from '../DirectoryRulesPage/DirectoryRulesPageContainer';
import { TooltipProvider } from '../../components/ui/Tooltip';
import {
  CreateArtifactModal,
  CreateArtifactModalType,
  ICreateArtifactModalOpenState,
} from '../../components/CreateArtifactModal';
import { CreateDocumentModal } from '../../components/CreateDocumentModal';
import { useRecordDirectoryVisit } from './hooks/useRecordDirectoryVisit';
import {
  buildDirectoryPath,
  buildDirectoryPathWithOptionalName,
  extractDirectoryIdFromDirectoryPath,
  extractDirectoryIdFromRouteParam,
  parseDirectoryTab,
} from '../../utils/directoryUrl';

/** Max artifacts loaded per type (server caps at 100). */
const ARTIFACT_PAGE_LIMIT = 100;

export const DirectoryDetailPageContainer = () => {
  const { directoryId: directoryRouteParam } = useParams<{ directoryId: string }>();
  const directoryId = useMemo(
    () => extractDirectoryIdFromRouteParam(directoryRouteParam),
    [directoryRouteParam],
  );
  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useDispatch();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();

  const getTabFromParams = (): PanelType => parseDirectoryTab(searchParams.get('tab'));

  const [activePanel, setActivePanel] = useState<PanelType>(getTabFromParams);

  // Update panel when URL params or directory changes
  useEffect(() => {
    setActivePanel(getTabFromParams());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directoryId, searchParams]);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editDialog, setEditDialog] = useState<{ directory: Directory | null }>({ directory: null });
  const [deleteDialog, setDeleteDialog] = useState<{ directory: Directory | null }>({ directory: null });
  const [moveDirectoryDialog, setMoveDirectoryDialog] = useState<{ directory: Directory | null }>({ directory: null });
  const [deleteDocDialog, setDeleteDocDialog] = useState<{ document: DocumentEnhanced | null }>({ document: null });
  const [moveDocDialog, setMoveDocDialog] = useState<{ document: DocumentEnhanced | null }>({ document: null });
  const [deleteArtifactDialog, setDeleteArtifactDialog] = useState<{ artifact: ArtifactToDelete | null }>({ artifact: null });
  const [createArtifactModal, setCreateArtifactModal] = useState<ICreateArtifactModalOpenState | null>(null);
  const [createDocumentModalOpen, setCreateDocumentModalOpen] = useState(false);
  const [subfolderPillsOpen, setSubfolderPillsOpen] = useState(true);
  const isMobile = useIsMobile();
  const subfolderOrder = useFolderOrderHandlers(directoryId ?? null);

  const handleOpenCreateArtifact = useCallback(
    (artifactType: CreateArtifactModalType, preselectedDocumentIds?: string[]) => {
      if (!directoryId) {
        return;
      }
      setCreateArtifactModal({
        artifactType,
        directoryId,
        ...(preselectedDocumentIds?.length
          ? { preselectedDocumentIds }
          : {}),
      });
    },
    [directoryId],
  );

  const handleOpenCreateArtifactFromDocument = useCallback(
    (artifactType: CreateArtifactModalType, documentId: string) => {
      handleOpenCreateArtifact(artifactType, [documentId]);
    },
    [handleOpenCreateArtifact],
  );

  useEffect(() => {
    const state = location.state as { openCreateArtifact?: ICreateArtifactModalOpenState } | null;
    if (!state?.openCreateArtifact || !directoryId) {
      return;
    }
    if (state.openCreateArtifact.directoryId !== directoryId) {
      return;
    }
    setCreateArtifactModal(state.openCreateArtifact);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [directoryId, location.pathname, location.search, location.state, navigate]);

  const handleCloseCreateArtifact = useCallback(() => {
    setCreateArtifactModal(null);
  }, []);

  const handleOpenCreateDocumentModal = useCallback(() => {
    setCreateDocumentModalOpen(true);
  }, []);

  const handleCloseCreateDocumentModal = useCallback(() => {
    setCreateDocumentModalOpen(false);
  }, []);

  const handleCreateDocumentRequestStarted = useCallback(() => {
    setCreateDocumentModalOpen(false);
    setActivePanel('sources');
    if (directoryId) {
      navigate(buildDirectoryPathWithOptionalName(directoryId, undefined, 'sources'), { replace: true });
    }
  }, [directoryId, navigate]);

  const {
    data: contents,
    isLoading,
    error,
  } = useGetDirectoryContentsWithArtifactSummariesQuery(
    { directoryId: directoryId ?? null, artifactLimit: ARTIFACT_PAGE_LIMIT },
    { skip: !directoryId }
  );

  const { data: ancestorsData } = useGetDirectoryAncestorsQuery(directoryId ?? '', {
    skip: !directoryId,
  });

  const { data: directoryRulesData } = useGetDirectoryRulesQuery(
      { directoryId: directoryId ?? '', includeAncestors: true },
      { skip: !directoryId },
    );

  const {
    data: directoryThreadsData,
    isLoading: isDirectoryThreadsLoading,
    isError: isDirectoryThreadsError,
  } = useListDirectoryAgentThreadsQuery(
    { directoryId: directoryId ?? '' },
    { skip: !directoryId },
  );

  const notesScope: INotesScope = { field: 'directoryId', id: directoryId ?? '' };
  const { currentData: notesPage } = useListVoiceStudyNotesQuery(
    { userId: user?.uid ?? '', scope: notesScope },
    { skip: !directoryId || !user },
  );

  const titleDirectory = contents?.directory;
  useRecordDirectoryVisit(directoryId, titleDirectory);

  useEffect(() => {
    if (!directoryId || !titleDirectory || titleDirectory.id !== directoryId) {
      return;
    }

    const canonicalPath = buildDirectoryPath(titleDirectory);
    if (location.pathname !== canonicalPath) {
      navigate(`${canonicalPath}${location.search}`, {
        replace: true,
        state: location.state,
      });
    }
  }, [directoryId, titleDirectory, location.pathname, location.search, location.state, navigate]);

  useEffect(() => {
    const directoryName = titleDirectory && titleDirectory.id === directoryId ? titleDirectory.name : undefined;
    document.title = directoryName ? `StudyForge - ${directoryName}` : 'StudyForge';

    return () => {
      document.title = 'StudyForge';
    };
  }, [titleDirectory, directoryId]);

  const parentDirectory =
    ancestorsData?.ancestors && ancestorsData.ancestors.length > 0
      ? ancestorsData.ancestors[ancestorsData.ancestors.length - 1]
      : null;

  const handleBack = useCallback(() => {
    const backTarget = resolveDirectoryBackTarget(location.state, parentDirectory);
    const parentBackState = resolveParentBackState(location.state);

    if (backTarget === DIRECTORY_DOCUMENTS_BACK_TARGET) {
      dispatch(setSelectedDirectory(null));
    } else if (backTarget.startsWith('/directory/')) {
      const backDirectoryId = extractDirectoryIdFromDirectoryPath(backTarget);
      if (backDirectoryId) {
        dispatch(setSelectedDirectory(backDirectoryId));
      }
    }

    navigate(backTarget, { replace: true, state: parentBackState });
  }, [dispatch, location.state, navigate, parentDirectory]);

  const handlePanelChange = useCallback(
    (panel: PanelType) => {
      setActivePanel(panel);
      if (!directoryId) {
        return;
      }
      const directoryName =
        titleDirectory && titleDirectory.id === directoryId ? titleDirectory.name : undefined;
      navigate(buildDirectoryPathWithOptionalName(directoryId, directoryName, panel), {
        replace: true,
        state: location.state,
      });
    },
    [directoryId, location.state, navigate, titleDirectory],
  );

  const handleArtifactGenerationStarted = useCallback(
    (directoryTab: string) => {
      setCreateArtifactModal(null);
      handlePanelChange(parseDirectoryTab(directoryTab));
    },
    [handlePanelChange],
  );

  if (!directoryId) {
    return (
      <Page showSidebar>
        <div className="p-6 text-muted-foreground">Invalid directory.</div>
      </Page>
    );
  }

  if (isLoading) {
    return (
      <Page showSidebar>
        <div className="flex justify-center items-center p-16">
          <Spinner size="md" />
        </div>
      </Page>
    );
  }

  if (error || !contents?.directory) {
    return (
      <Page showSidebar>
        <Card className="m-4 border-destructive">
          <CardContent className="p-4">
            <p className="text-destructive">Could not load this directory.</p>
            <Button variant="outline" className="mt-4" onClick={() => navigate('/documents')}>
              Back to directories
            </Button>
          </CardContent>
        </Card>
      </Page>
    );
  }

  const dir = contents.directory;
  const subdirectories = contents.subdirectories || [];
  const documents = contents.documents || [];
  const artifactSummaries = contents.artifactSummaries || [];
  const directoryRules = directoryRulesData?.rules ?? [];
  const ruleNamesMap = new Map<string, string>(
    directoryRules.map((rule) => [rule.id, rule.name]),
  );
  const ancestors = ancestorsData?.ancestors || [];

  // The load is capped at ARTIFACT_PAGE_LIMIT per type.
  const artifactCountsByType = new Map<string, number>();
  for (const artifact of artifactSummaries) {
    artifactCountsByType.set(artifact.type, (artifactCountsByType.get(artifact.type) ?? 0) + 1);
  }
  const artifactsTruncated = [...artifactCountsByType.values()].some(
    (count) => count >= ARTIFACT_PAGE_LIMIT,
  );
  const directoryThreads = directoryThreadsData?.threads ?? [];

  return (
    <TooltipProvider>
    <Page showSidebar>
      <div className="mx-auto flex w-full max-w-5xl flex-col space-y-6 p-4 md:p-6">
        {/* Header: compact Back + Breadcrumb, title/actions, subfolder pills */}
        <div className="flex flex-col gap-2">
          {/* Back + breadcrumb on one row */}
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <button
              type="button"
              className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
              onClick={handleBack}
            >
              <ArrowLeft size={14} />
              Back
            </button>
            <span className="text-border" aria-hidden="true">
              |
            </span>
            <nav className="flex flex-wrap items-center gap-1">
              <Link to="/documents" className="hover:text-foreground">
                Directories
              </Link>
              {ancestors.map((a: Directory) => (
                <span key={a.id} className="flex items-center gap-1">
                  <span className="text-border">/</span>
                  <Link to={buildDirectoryPath(a)} className="hover:text-foreground">
                    {a.name}
                  </Link>
                </span>
              ))}
              <span className="text-border">/</span>
              <span className="text-foreground font-medium">{dir.name}</span>
            </nav>
          </div>

          {/* Directory title + actions row */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold flex items-center gap-2">
                {(() => {
                  const TitleIcon = ICON_MAP[dir.icon || 'Folder'] || Folder;
                  return <TitleIcon size={28} color={dir.color || undefined} className={!dir.color ? 'text-primary' : ''} />;
                })()}
                {dir.name}
              </h1>
              {dir.description && (
                <p className="text-muted-foreground mt-1 text-sm max-w-2xl">{dir.description}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <Button variant="outline" size="sm" className="gap-2" onClick={() => setCreateDialogOpen(true)}>
                <FolderPlus size={16} />
                New subfolder
              </Button>
              <Button size="sm" className="gap-2" onClick={handleOpenCreateDocumentModal}>
                Add document
              </Button>
            </div>
          </div>

          {/* Subfolder pills */}
          {subdirectories.length > 0 && (
            <div className="flex items-start gap-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => setSubfolderPillsOpen((open) => !open)}
                aria-expanded={subfolderPillsOpen}
                aria-label={subfolderPillsOpen ? 'Hide subfolders' : 'Show subfolders'}
              >
                {subfolderPillsOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </Button>
              {subfolderPillsOpen && (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <SortableFolderGrid
                    folders={subdirectories}
                    onReorder={subfolderOrder.handleReorderFolders}
                    disabled={isMobile}
                    className="contents"
                    tileClassName="rounded-full"
                    renderFolder={(sub: Directory) => {
                      const IconComponent = ICON_MAP[sub.icon || 'Folder'] || Folder;
                      return (
                        <div
                          className="group/pill inline-flex items-center gap-0.5 rounded-full border border-border text-sm hover:bg-muted/50 transition-colors"
                        >
                          <Link
                            to={buildDirectoryPath(sub)}
                            draggable={false}
                            state={buildChildDirectoryNavigationState(dir, location.state)}
                            className="inline-flex items-center gap-1.5 px-3 py-1"
                          >
                            <IconComponent
                              size={14}
                              color={sub.color || undefined}
                              className={sub.color ? 'shrink-0' : 'text-primary shrink-0'}
                            />
                            {sub.name}
                          </Link>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6 rounded-full text-muted-foreground hover:text-foreground"
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`Actions for ${sub.name}`}
                              >
                                <MoreVertical size={14} />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onClick={() => setEditDialog({ directory: sub })}
                              >
                                <Pencil size={14} className="mr-2" />
                                Edit
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => setMoveDirectoryDialog({ directory: sub })}
                              >
                                <FolderInput size={14} className="mr-2" />
                                Move to...
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() =>
                                  navigate(
                                    buildDirectoryPathWithOptionalName(sub.id, sub.name, 'rules'),
                                  )
                                }
                              >
                                <Shield size={14} className="mr-2" />
                                Manage prompts
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => setDeleteDialog({ directory: sub })}
                              >
                                <Trash2 size={14} className="mr-2" />
                                Delete folder
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      );
                    }}
                  />
                  {hasManualFolderOrder(subdirectories) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 gap-1.5 text-muted-foreground hover:text-foreground"
                      onClick={subfolderOrder.handleResetFolderOrder}
                      disabled={subfolderOrder.isResettingFolderOrder}
                    >
                      <ArrowDownAZ size={16} aria-hidden="true" />
                      Sort A–Z
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Main layout: Icon Sidebar + Content Panel */}
        <div className="flex gap-4">
          <div>
            <DirectoryIconSidebar
              activePanel={activePanel}
              onPanelChange={handlePanelChange}
              counts={{
                sources: documents.length,
                artifacts: artifactSummaries.length,
                notes: notesPage && notesPage.notes.length + Number(Boolean(notesPage.next)),
                chats: directoryThreads.length,
              }}
            />
          </div>
          <div className="min-w-0 flex-1">
            {activePanel === 'sources' && (
              <SourcesPanel
                documents={documents}
                directoryId={directoryId}
                onDeleteDocument={(doc) => setDeleteDocDialog({ document: doc })}
                onMoveDocument={(doc) => setMoveDocDialog({ document: doc })}
                ruleNamesMap={ruleNamesMap}
                onCreateArtifactFromDocument={handleOpenCreateArtifactFromDocument}
              />
            )}
            {activePanel === 'artifacts' && (
              <ArtifactsPanel
                artifacts={artifactSummaries}
                directoryId={directoryId}
                mayBeTruncated={artifactsTruncated}
                perTypeLimit={ARTIFACT_PAGE_LIMIT}
                onDeleteArtifact={(artifact) => setDeleteArtifactDialog({ artifact })}
                ruleNamesMap={ruleNamesMap}
                onCreate={(artifactType) => handleOpenCreateArtifact(artifactType)}
              />
            )}
            {activePanel === 'notes' && (
              <section className="space-y-4" aria-labelledby="directory-notes-heading">
                <h2 id="directory-notes-heading" className="text-lg font-semibold">Notes</h2>
                <VoiceStudyNotesList key={`${user?.uid}/${directoryId}`} scope={notesScope} />
              </section>
            )}
            {activePanel === 'chats' && (
              <ChatsPanel
                threads={directoryThreads}
                isLoading={isDirectoryThreadsLoading}
                hasError={isDirectoryThreadsError}
              />
            )}
            {activePanel === 'rules' && (
              <DirectoryRulesPageProvider directoryId={directoryId}>
                <DirectoryRulesPageContainer variant="panel" />
              </DirectoryRulesPageProvider>
            )}
          </div>
        </div>
      </div>

      {/* Dialogs */}
      <CreateDirectoryDialog
        isOpen={createDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
        parentId={directoryId}
        onSuccess={() => setCreateDialogOpen(false)}
      />

      <EditDirectoryDialog
        isOpen={!!editDialog.directory}
        onClose={() => setEditDialog({ directory: null })}
        directory={editDialog.directory}
        onSuccess={() => setEditDialog({ directory: null })}
      />

      <DeleteDirectoryDialog
        isOpen={!!deleteDialog.directory}
        onClose={() => setDeleteDialog({ directory: null })}
        directory={deleteDialog.directory}
        onSuccess={() => setDeleteDialog({ directory: null })}
      />

      <MoveDirectoryDialog
        isOpen={!!moveDirectoryDialog.directory}
        onClose={() => setMoveDirectoryDialog({ directory: null })}
        directory={moveDirectoryDialog.directory}
        onSuccess={() => setMoveDirectoryDialog({ directory: null })}
      />

      <DeleteDocumentDialog
        isOpen={!!deleteDocDialog.document}
        onClose={() => setDeleteDocDialog({ document: null })}
        document={deleteDocDialog.document}
        onSuccess={() => setDeleteDocDialog({ document: null })}
      />

      <MoveDocumentDialog
        isOpen={!!moveDocDialog.document}
        onClose={() => setMoveDocDialog({ document: null })}
        document={moveDocDialog.document}
        currentDirectoryId={directoryId}
        onSuccess={() => setMoveDocDialog({ document: null })}
      />

      <DeleteArtifactDialog
        isOpen={!!deleteArtifactDialog.artifact}
        onClose={() => setDeleteArtifactDialog({ artifact: null })}
        artifact={deleteArtifactDialog.artifact}
      />

      <CreateArtifactModal
        open={createArtifactModal !== null}
        state={createArtifactModal}
        onClose={handleCloseCreateArtifact}
        onGenerationStarted={handleArtifactGenerationStarted}
      />

      <CreateDocumentModal
        open={createDocumentModalOpen}
        directoryId={directoryId}
        onClose={handleCloseCreateDocumentModal}
        onRequestStarted={handleCreateDocumentRequestStarted}
      />
    </Page>
    </TooltipProvider>
  );
};

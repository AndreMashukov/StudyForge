import React, { useCallback, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Page } from '../../../components/Page';
import { VoiceStudyNotesList } from '../../../components/VoiceStudyNotesList';
import { ActionsDropdown } from '../../../components/ui/ActionsDropdown';
import { DocumentContentRenderer } from '../../../components/DocumentContentRenderer';
import { TocItem } from '../../../components/MarkdownRenderer';
import { resolveDocumentContentFormat } from '@shared-types';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/Card';
import { BreadcrumbNav } from '../../../components/BreadcrumbNav';
import {
  Brain,
  ArrowLeft,
  Download,
  FileDown,
  List,
  NotebookText,
  X,
  Calendar,
  Layers,
  Presentation,
  Network,
  ListOrdered,
  Puzzle,
} from 'lucide-react';
import { useDocumentViewerPageContext } from '../context';
import { Spinner } from '../../../components/ui/Spinner';
import {
  selectTocItems,
  selectShowToc,
  selectIsExporting,
} from '../../../store/slices/documentViewerPageSlice';
import { setSelectedDirectory } from '../../../store/slices/directorySlice';
import { buildDirectoryPath } from '../../../utils/directoryUrl';
import { formatDateWithOptions } from '../../../utils/dateUtils';
import {
  CreateArtifactModal,
  CreateArtifactModalType,
  ICreateArtifactModalOpenState,
} from '../../../components/CreateArtifactModal';
import { useToast } from '../../../components/Toast';
import { DocumentVoiceStudy } from './DocumentVoiceStudy/DocumentVoiceStudy';

// Recursive component to render nested TOC items
const TocItemComponent: React.FC<{
  item: TocItem;
  onItemClick: (id: string) => void;
  depth?: number;
}> = ({ item, onItemClick, depth = 0 }) => {
  const getTextSize = (level: number) => {
    switch (level) {
      case 1: return "text-sm font-medium";
      case 2: return "text-sm font-normal";
      case 3: return "text-xs font-normal";
      default: return "text-xs font-light";
    }
  };

  const getOpacity = (depth: number) => {
    return depth > 2 ? "opacity-75" : "opacity-100";
  };

  return (
    <div className="space-y-0.5">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onItemClick(item.id)}
        className={`w-full justify-start h-auto py-1.5 px-2 hover:bg-muted/70 transition-colors ${getTextSize(item.level)} ${getOpacity(depth)}`}
        style={{ paddingLeft: `${depth * 0.75 + 0.5}rem` }}
      >
        <span className="truncate text-left leading-relaxed">{item.title}</span>
      </Button>
      {item.children && item.children.length > 0 && (
        <div className="space-y-0.5">
          {item.children.map((child) => (
            <TocItemComponent
              key={child.id}
              item={child}
              onItemClick={onItemClick}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const DocumentViewerPageContainer = () => {
  const { documentId } = useParams<{ documentId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const showNotes = searchParams.get('notes') === '1';
  const dispatch = useDispatch();
  const {
    documentApi,
    contentApi,
    handlers,
    spokenAnswerAccess,
    contentRef,
  } = useDocumentViewerPageContext();
  
  // Access Redux state directly
  const tocItems = useSelector(selectTocItems);
  const showToc = useSelector(selectShowToc);
  const isExporting = useSelector(selectIsExporting);
  const [createArtifactModal, setCreateArtifactModal] = useState<ICreateArtifactModalOpenState | null>(null);
  const { showToast } = useToast();

  const contentFormat = resolveDocumentContentFormat(
    contentApi.data?.contentFormat ?? documentApi.data?.contentFormat
  );
  const isLegacyMarkdown = contentFormat === 'markdown';

  const handleToggleNotes = () => {
    const next = new URLSearchParams(searchParams);
    if (showNotes) next.delete('notes');
    else next.set('notes', '1');
    setSearchParams(next, { replace: true });
  };

  const handleBreadcrumbNavigate = (directory: { id: string; name: string } | null) => {
    dispatch(setSelectedDirectory(directory?.id ?? null));
    if (directory) {
      navigate(buildDirectoryPath(directory));
      return;
    }
    navigate('/documents');
  };

  const handleOpenCreateArtifact = useCallback(
    (artifactType: CreateArtifactModalType) => {
      if (!documentId) {
        return;
      }

      const directoryId = documentApi.data?.directoryId;
      if (!directoryId) {
        showToast('This document must belong to a directory before generating artifacts.', 'error');
        return;
      }

      setCreateArtifactModal({
        artifactType,
        directoryId,
        preselectedDocumentIds: [documentId],
      });
    },
    [documentApi.data?.directoryId, documentId, showToast],
  );

  const handleCloseCreateArtifact = useCallback(() => {
    setCreateArtifactModal(null);
  }, []);

  // Early returns for loading and error states
  if (!documentId) {
    return (
      <Page showSidebar={true}>
        <Card className="m-4 border-destructive">
          <CardContent className="p-6">
            <p className="text-destructive mb-4">No document ID provided in the URL</p>
            <Button 
              variant="outline"
              onClick={() => window.history.back()}
            >
              Go Back
            </Button>
          </CardContent>
        </Card>
      </Page>
    );
  }

  if (documentApi.isLoading) {
    return (
      <Page showSidebar={true}>
        <div className="flex items-center justify-center p-8">
          <Spinner size="md" />
          <span className="ml-3 text-muted-foreground">Loading document...</span>
        </div>
      </Page>
    );
  }

  if (documentApi.error || !documentApi.data) {
    return (
      <Page showSidebar={true}>
        <Card className="m-4 border-destructive">
          <CardContent className="p-6">
            <p className="text-destructive mb-2">Error loading document</p>
            <p className="text-sm text-muted-foreground mb-4">
              {documentApi.error ? JSON.stringify(documentApi.error) : 'Document not found'}
            </p>
            <Button 
              variant="outline"
              onClick={() => window.history.back()}
            >
              Go Back
            </Button>
          </CardContent>
        </Card>
      </Page>
    );
  }

  return (
    <Page showSidebar={true}>
      <div className="mx-auto min-w-0 max-w-4xl space-y-6 max-xl:pb-24">
        {/* Header */}
        <div className="bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 sticky top-0 z-10 border-b">
          <div className="flex min-w-0 flex-wrap items-center gap-3 px-4 py-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.history.back()}
              className="flex items-center gap-2 flex-shrink-0"
            >
              <ArrowLeft size={16} />
              Go Back
            </Button>
            <BreadcrumbNav
              directoryId={documentApi.data.directoryId || null}
              onNavigate={handleBreadcrumbNavigate}
              lastItemClickable
              className="min-w-0 flex-1"
            />
          </div>
        </div>

        {/* Document Info */}
        <Card className="border-0 shadow-none">
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-3">
              <div className="space-y-2 min-w-0">
                <CardTitle className="break-words text-2xl font-bold leading-tight">
                  {documentApi.data.title}
                </CardTitle>
                {documentApi.data.description && (
                  <p className="text-muted-foreground text-base leading-relaxed">
                    {documentApi.data.description}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {import.meta.env.NX_PUBLIC_DOCUMENT_VOICE_ENABLED === 'true' &&
                  documentApi.data.id === documentId &&
                  (!documentApi.data.generationStatus ||
                    documentApi.data.generationStatus === 'completed') &&
                  Boolean(contentApi.data?.content.trim()) && (
                    <DocumentVoiceStudy
                      key={documentId}
                      documentId={documentId}
                      title={documentApi.data.title}
                      contentRef={contentRef}
                    />
                  )}
                <Button
                  type="button" variant="outline" size="sm" className="gap-2"
                  aria-expanded={showNotes} aria-controls="document-notes" onClick={handleToggleNotes}
                >
                  <NotebookText size={16} aria-hidden="true" /> Notes
                </Button>
                {/* TOC Toggle */}
                {tocItems.length > 0 && (
                  <Button
                    variant={showToc ? "default" : "outline"}
                    size="sm"
                    onClick={handlers.handleToggleToc}
                  >
                    <List size={16} className="mr-2" />
                    {showToc ? 'Hide TOC' : 'Show TOC'}
                  </Button>
                )}

                {/* Export dropdown */}
                {contentApi.data?.content && (
                  <ActionsDropdown
                    align="end"
                    trigger={
                      <Button variant="outline" size="sm">
                        <FileDown size={16} className="mr-2" />
                        Export
                      </Button>
                    }
                    items={[
                      {
                        id: 'download-md',
                        label: 'Download MD',
                        icon: <FileDown size={14} />,
                        onClick: handlers.handleDownloadMd,
                      },
                      {
                        id: 'export-pdf',
                        label: isExporting ? 'Exporting...' : 'Export PDF',
                        icon: <Download size={14} />,
                        onClick: handlers.handleExportPDF,
                        disabled: isExporting,
                      },
                    ]}
                  />
                )}

                {/* Actions Dropdown */}
                <ActionsDropdown
                  items={[
                    {
                      id: 'create-quiz',
                      label: 'Create Quiz',
                      icon: <Brain size={16} />,
                      onClick: () => handleOpenCreateArtifact('quizzes'),
                    },
                    {
                      id: 'generate-flashcards',
                      label: 'Generate Flashcards',
                      icon: <Layers size={16} />,
                      onClick: () => handleOpenCreateArtifact('cards'),
                    },
                    {
                      id: 'generate-slide-deck',
                      label: 'Generate Slide Deck',
                      icon: <Presentation size={16} />,
                      onClick: () => handleOpenCreateArtifact('slides'),
                    },
                    {
                      id: 'create-diagram-quiz',
                      label: 'Create Diagram Quiz',
                      icon: <Network size={16} />,
                      onClick: () => handleOpenCreateArtifact('diagramQuizzes'),
                    },
                    {
                      id: 'create-sequence-quiz',
                      label: 'Create Sequence Quiz',
                      icon: <ListOrdered size={16} />,
                      onClick: () => handleOpenCreateArtifact('sequenceQuizzes'),
                    },
                    {
                      id: 'create-match-quiz',
                      label: 'Create Match Quiz',
                      icon: <Puzzle size={16} />,
                      onClick: () => handleOpenCreateArtifact('matchQuizzes'),
                    },
                  ]}
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Calendar size={14} />
                Created {formatDateWithOptions(documentApi.data.createdAt)}
              </span>
              <span className="flex items-center gap-1.5">
                <Calendar size={14} />
                Updated {formatDateWithOptions(documentApi.data.updatedAt)}
              </span>
            </div>
          </CardContent>
        </Card>

        <section id="document-notes" hidden={!showNotes} className="space-y-4 px-3">
          {showNotes ? (
            <>
              <h2 className="text-lg font-semibold">Notes</h2>
              <VoiceStudyNotesList key={documentId} scope={{ field: 'documentId', id: documentId }} />
            </>
          ) : null}
        </section>

        {/* Main Content Area */}
        <div className="relative flex min-w-0 gap-6">
          {/* TOC Sidebar */}
          {showToc && tocItems.length > 0 && (
            <div className="w-72 flex-shrink-0 hidden lg:block">
              <Card className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-hidden border shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base font-semibold">Table of Contents</CardTitle>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handlers.handleToggleToc}
                      className="h-6 w-6 p-0 hover:bg-muted"
                    >
                      <X size={14} />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="pt-0 overflow-y-auto max-h-[calc(100vh-12rem)] scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent">
                  <nav className="space-y-0.5">
                    {tocItems.map((item) => (
                      <TocItemComponent
                        key={item.id}
                        item={item}
                        onItemClick={handlers.handleTocItemClick}
                      />
                    ))}
                  </nav>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Mobile TOC Overlay */}
          {showToc && tocItems.length > 0 && (
            <div className="lg:hidden fixed inset-0 z-50 bg-background/80 backdrop-blur-sm">
              <div className="fixed left-4 top-20 bottom-4 w-80 max-w-[calc(100vw-2rem)]">
                <Card className="h-full overflow-hidden border shadow-lg">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-base font-semibold">Table of Contents</CardTitle>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handlers.handleToggleToc}
                        className="h-6 w-6 p-0 hover:bg-muted"
                      >
                        <X size={14} />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-0 overflow-y-auto flex-1 scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent">
                    <nav className="space-y-0.5">
                      {tocItems.map((item) => (
                        <TocItemComponent
                          key={item.id}
                          item={item}
                          onItemClick={(id) => {
                            handlers.handleTocItemClick(id);
                            handlers.handleToggleToc(); // Close TOC on mobile after clicking
                          }}
                        />
                      ))}
                    </nav>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}

          {/* Content Area */}
          <div className="flex-1 min-w-0">
            <Card ref={contentRef}>
              <CardContent className="p-6">
                {contentApi.isLoading ? (
                  <div className="flex justify-center items-center py-12">
                    <Spinner size="md" />
                    <span className="ml-3 text-muted-foreground">Loading document content...</span>
                  </div>
                ) : contentApi.error ? (
                  <div className="text-center py-12">
                    <p className="text-destructive mb-4">Failed to load document content</p>
                    <p className="text-sm text-muted-foreground mb-4">
                      {JSON.stringify(contentApi.error)}
                    </p>
                    <Button 
                      variant="outline"
                      onClick={() => contentApi.refetch()}
                    >
                      Try Again
                    </Button>
                  </div>
                ) : contentApi.data?.content ? (
                  <>
                    {isLegacyMarkdown ? (
                      <p className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                        Legacy markdown document. Content is read-only; new documents are generated as HTML.
                      </p>
                    ) : null}
                    <DocumentContentRenderer
                      content={contentApi.data.content}
                      contentFormat={contentFormat}
                      onTocGenerated={handlers.handleTocGenerated}
                      scratchPads={documentApi.data?.scratchPads}
                      onRegenerateScratchPad={handlers.handleRegenerateScratchPad}
                      onClearScratchPadMemory={handlers.handleClearScratchPadMemory}
                      onEvaluateScratchPad={handlers.handleEvaluateScratchPad}
                      onSaveScratchPadAnswer={handlers.handleSaveScratchPadAnswer}
                      onTranscribeScratchPad={handlers.handleTranscribeScratchPad}
                      spokenAnswerAccess={spokenAnswerAccess}
                    />
                  </>
                ) : (
                  <div className="text-center py-12 text-muted-foreground">
                    <p className="mb-4">No content available</p>
                    {documentApi.data?.description && (
                      <Card className="mt-4 text-left">
                        <CardHeader>
                          <CardTitle className="text-base">Description</CardTitle>
                        </CardHeader>
                        <CardContent>
                          <p>{documentApi.data.description}</p>
                        </CardContent>
                      </Card>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      <CreateArtifactModal
        open={createArtifactModal !== null}
        state={createArtifactModal}
        onClose={handleCloseCreateArtifact}
      />
    </Page>
  );
};

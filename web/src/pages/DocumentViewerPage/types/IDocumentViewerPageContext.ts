import {
  DocumentContentFormat,
  DocumentEnhanced,
  type EvaluateScratchPadAnswerResponse,
  type IScratchPadAttempt,
  type SaveScratchPadAnswerResponse,
} from '@shared-types';
import type { ISpokenAnswerClip } from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import type { SpokenAnswerAccess } from '../../../components/DocumentHtmlContent/SpokenAnswer';
import { TocItem } from '../../../components/MarkdownRenderer';

export interface IDocumentViewerPageContext {
  documentApi: {
    data?: DocumentEnhanced;
    isLoading: boolean;
    error?: unknown;
    refetch: () => void;
  };
  contentApi: {
    data?: { content: string; contentFormat: DocumentContentFormat };
    isLoading: boolean;
    error?: unknown;
    refetch: () => void;
  };
  handlers: {
    handleTocGenerated: (toc: TocItem[]) => void;
    handleExportPDF: () => Promise<void>;
    handleDownloadMd: () => void;
    handleToggleToc: () => void;
    handleTocItemClick: (id: string) => void;
    handleRegenerateScratchPad: (sectionIndex: number) => Promise<void>;
    handleClearScratchPadMemory: (sectionIndex: number) => Promise<void>;
    handleEvaluateScratchPad: (
      sectionIndex: number,
      question: string,
      userAnswer: string,
    ) => Promise<EvaluateScratchPadAnswerResponse>;
    handleSaveScratchPadAnswer: (
      sectionIndex: number,
      attempt: IScratchPadAttempt,
    ) => Promise<SaveScratchPadAnswerResponse>;
    handleTranscribeScratchPad: (
      sectionIndex: number,
      question: string,
      clip: ISpokenAnswerClip,
    ) => Promise<string>;
    isExporting: boolean;
  };
  /** Whether the learner's plan lets them speak scratch pad answers. */
  spokenAnswerAccess: SpokenAnswerAccess;
  contentRef: React.RefObject<HTMLDivElement | null>;
}

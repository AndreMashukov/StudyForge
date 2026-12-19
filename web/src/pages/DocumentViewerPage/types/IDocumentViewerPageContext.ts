import {
  DocumentContentFormat,
  DocumentEnhanced,
  type EvaluateScratchPadAnswerResponse,
  type IScratchPadAttempt,
  type SaveScratchPadAnswerResponse,
} from '@shared-types';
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
    isExporting: boolean;
  };
  contentRef: React.RefObject<HTMLDivElement | null>;
}

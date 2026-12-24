import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: '@study-forge/ui',
        replacement: fileURLToPath(
          new URL('../libs/ui/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@shared-types\/(.+)$/,
        replacement: fileURLToPath(
          new URL('../libs/shared-types/src/$1', import.meta.url),
        ),
      },
      {
        find: '@shared-types',
        replacement: fileURLToPath(
          new URL('../libs/shared-types/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@studyforge\/client-data\/(.*)$/,
        replacement: fileURLToPath(
          new URL('../libs/client-data/src/$1', import.meta.url),
        ),
      },
      {
        find: /^@studyforge\/client-data$/,
        replacement: fileURLToPath(
          new URL('../libs/client-data/src/index.ts', import.meta.url),
        ),
      },
    ],
  },
  test: {
    environment: 'node',
    include: [
      'src/store/api/ScratchPad/**/*.spec.ts',
      'src/store/slices/agentComposerSlice.spec.ts',
      'src/components/AgentPanel/**/*.spec.tsx',
      'src/components/CompactRuleSelector/*.spec.tsx',
      'src/components/CreateArtifactModal/*.spec.tsx',
      'src/pages/HomePage/**/*.spec.ts',
      'src/pages/DocumentsPage/libraryNavigation.spec.tsx',
      'src/pages/DocumentViewerPage/**/*.spec.tsx',
      'src/pages/NoteViewerPage/**/*.spec.tsx',
      'src/components/VoiceStudyNotesList/*.spec.tsx',
      'src/components/DocumentHtmlContent/*.spec.tsx',
      'src/services/dashboardArtifacts.spec.ts',
      'src/services/statistics*.spec.ts',
      'src/services/studyTimeTracker.spec.ts',
      'src/services/usageFirestore.spec.ts',
      'src/store/api/Statistics/*.spec.ts',
      'src/pages/HomePage/HomePageContainer/DirectoryShareChart/*.spec.ts',
      'src/pages/SlideDeckPage/**/*.spec.ts',
      'src/utils/slideDeckImageExport.spec.ts',
      'src/utils/applyMermaidLabelTooltips.spec.ts',
      'src/utils/ruleApplicabilityUtils.spec.ts',
      'src/components/MathText/*.spec.tsx',
      'src/pages/SupportPage/*.spec.ts',
    ],
  },
});

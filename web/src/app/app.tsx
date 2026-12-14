import { Navigate, Route, Routes } from 'react-router-dom';
import { Provider, useSelector } from 'react-redux';
import { ThemeProvider, useTheme } from '@study-forge/ui';
import { store } from '../store';
import { selectIsLoading } from '../store/slices/uiSlice';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { FullscreenProvider } from '../contexts/FullscreenContext';
import { ToastProvider, ToastContainer } from '../components/Toast';
import { ReduxToastBridge } from '../components/Toast/ReduxToastBridge';
import { GlobalLoadingOverlay } from '../components/GlobalLoadingOverlay';
import { MainLayout } from '../components/MainLayout';
import { ProtectedRoute } from '../utils/ProtectedRoute';
import { ClusterLoader } from '../components/ClusterLoader';
import { HomePage } from '../pages/HomePage';
import { AuthPage } from '../pages/AuthPage';
import { QuizPage } from '../pages/QuizPage';
import { ProfilePage } from '../pages/ProfilePage';
import { DocumentsPage } from '../pages/DocumentsPage';
import { DocumentViewerPage } from '../pages/DocumentViewerPage';
import { NoteViewerPage } from '../pages/NoteViewerPage';
import { RulesPage } from '../pages/RulesPage';
import { RuleEditorPage } from '../pages/RuleEditorPage';
import { DirectoryRulesRedirect } from './DirectoryRulesRedirect';
import { FlashcardSetPage } from '../pages/FlashcardSetPage';
import { SlideDeckPage } from '../pages/SlideDeckPage';
import { DiagramQuizPage } from '../pages/DiagramQuizPage';
import { SequenceQuizPage } from '../pages/SequenceQuizPage';
import { MatchQuizPage } from '../pages/MatchQuizPage';
import { StatisticsPage } from '../pages/StatisticsPage';
import { SettingsPage } from '../pages/SettingsPage';
import { UsagePage } from '../pages/UsagePage';
import { WelcomePage } from '../pages/WelcomePage';
import { SupportPage } from '../pages/SupportPage/SupportPage';
import { SupportQuestionPage } from '../pages/SupportPage/SupportQuestionPage';
import { SupportTicketPage } from '../pages/SupportPage/SupportTicketPage';
import { Page } from '../components/Page';
import { DirectoryDetailPage } from '../pages/DirectoryDetailPage';
import { QuizIndexRedirect } from '../utils/QuizIndexRedirect';
import { CreateArtifactRouteRedirect } from '../utils/CreateArtifactRouteRedirect';
import { NotFoundPage } from '../pages/NotFoundPage';

export function App() {
  return (
    <Provider store={store}>
      <ThemeProvider>
        <AuthProvider>
          <FullscreenProvider>
            <ToastProvider>
              <ReduxToastBridge />
              <AppShell />
              <ToastContainer />
            </ToastProvider>
          </FullscreenProvider>
        </AuthProvider>
      </ThemeProvider>
    </Provider>
  );
}

const AppShell = () => {
  const isLoading = useSelector(selectIsLoading);

  return (
    <>
      <div inert={isLoading ? true : undefined}>
        <AppContent />
      </div>
      <GlobalLoadingOverlay />
    </>
  );
};

const AppContent = () => {
  const { loading } = useAuth();
  const { currentTheme } = useTheme();

  if (loading) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ backgroundColor: currentTheme.colors.background }}
      >
        <div className="text-center">
          <ClusterLoader
            size="lg"
            className="mx-auto mb-4"
            label="Initializing StudyForge"
          />
          <p
            className="mt-4 font-medium"
            style={{ color: currentTheme.colors.mutedForeground }}
          >
            Initializing...
          </p>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      {/* Auth route - accessible when not authenticated */}
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/dashboard" element={<Navigate to="/" replace />} />

      {/* Protected routes - wrapped in MainLayout */}
      <Route
        path="/"
        element={
          <MainLayout>
            <ProtectedRoute>
              <HomePage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/quiz/create"
        element={
          <MainLayout>
            <ProtectedRoute>
              <CreateArtifactRouteRedirect directoryTab="quizzes" artifactType="quizzes" />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      {/* /quiz?directoryId= or /quiz/?directoryId= — no :quizId; send users to the folder */}
      <Route
        path="/quiz"
        element={
          <MainLayout>
            <ProtectedRoute>
              <QuizIndexRedirect />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/quiz/"
        element={
          <MainLayout>
            <ProtectedRoute>
              <QuizIndexRedirect />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/quiz/:quizId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <QuizPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/profile"
        element={
          <MainLayout>
            <ProtectedRoute>
              <ProfilePage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      {/* Document Management Routes */}
      <Route
        path="/documents"
        element={
          <MainLayout>
            <ProtectedRoute>
              <DocumentsPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/directory/:directoryId"
        element={
          <MainLayout>
            <DirectoryDetailPage />
          </MainLayout>
        }
      />
      <Route
        path="/document/:documentId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <DocumentViewerPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/note/:noteId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <NoteViewerPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      {/* Flashcard Management Routes */}
      <Route
        path="/flashcards/create"
        element={
          <MainLayout>
            <ProtectedRoute>
              <CreateArtifactRouteRedirect directoryTab="cards" artifactType="cards" />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/flashcards/:flashcardSetId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <FlashcardSetPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      {/* Slide Deck Management Routes */}
      <Route
        path="/slides/create"
        element={
          <MainLayout>
            <ProtectedRoute>
              <CreateArtifactRouteRedirect directoryTab="slides" artifactType="slides" />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/slides/:slideDeckId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <SlideDeckPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/diagram-quiz/create"
        element={
          <MainLayout>
            <ProtectedRoute>
              <CreateArtifactRouteRedirect
                directoryTab="diagramQuizzes"
                artifactType="diagramQuizzes"
              />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/diagram-quiz/:diagramQuizId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <DiagramQuizPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/sequence-quiz/create"
        element={
          <MainLayout>
            <ProtectedRoute>
              <CreateArtifactRouteRedirect
                directoryTab="sequenceQuizzes"
                artifactType="sequenceQuizzes"
              />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/sequence-quiz/:sequenceQuizId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <SequenceQuizPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/match-quiz/create"
        element={
          <MainLayout>
            <ProtectedRoute>
              <CreateArtifactRouteRedirect
                directoryTab="matchQuizzes"
                artifactType="matchQuizzes"
              />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/match-quiz/:matchQuizId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <MatchQuizPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      {/* Quiz Management Routes */}
      <Route
        path="/quizzes/results"
        element={
          <MainLayout>
            <ProtectedRoute>
              <Page showSidebar={true}>
                <div className="max-w-4xl mx-auto">
                  <div className="text-center text-muted-foreground">
                    Quiz Results page coming soon...
                  </div>
                </div>
              </Page>
            </ProtectedRoute>
          </MainLayout>
        }
      />

      {/* Rule Editor Routes */}
      <Route
        path="/rules/editor"
        element={
          <MainLayout>
            <ProtectedRoute>
              <RuleEditorPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/rules/editor/:ruleId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <RuleEditorPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      {/* Rules Management Route */}
      <Route
        path="/rules"
        element={
          <MainLayout>
            <ProtectedRoute>
              <RulesPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      {/* Legacy directory rules URL redirects to directory Rules tab */}
      <Route
        path="/directories/:directoryId/rules"
        element={
          <MainLayout>
            <ProtectedRoute>
              <DirectoryRulesRedirect />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/settings"
        element={
          <MainLayout>
            <ProtectedRoute>
              <SettingsPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/welcome"
        element={
          <MainLayout>
            <ProtectedRoute>
              <WelcomePage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/usage"
        element={
          <MainLayout>
            <ProtectedRoute>
              <UsagePage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/support"
        element={
          <MainLayout>
            <ProtectedRoute>
              <SupportPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route path="/support/ask" element={<Navigate to="/support" replace />} />
      <Route path="/support/ask/*" element={<Navigate to="/support" replace />} />
      <Route
        path="/support/question/:commandId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <SupportQuestionPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/support/:ticketId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <SupportTicketPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="/statistics"
        element={
          <MainLayout>
            <ProtectedRoute>
              <StatisticsPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/statistics/quizzes/:quizType/:quizId"
        element={
          <MainLayout>
            <ProtectedRoute>
              <StatisticsPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
      <Route
        path="/stats"
        element={
          <MainLayout>
            <ProtectedRoute>
              <StatisticsPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />

      <Route
        path="*"
        element={
          <MainLayout>
            <ProtectedRoute>
              <NotFoundPage />
            </ProtectedRoute>
          </MainLayout>
        }
      />
    </Routes>
  );
};

export default App;

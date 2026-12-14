import { getFirestore } from 'firebase-admin/firestore';

function db() {
  return getFirestore();
}

function validateUserId(userId: string): void {
  if (!userId || typeof userId !== 'string' || userId.trim().length === 0) {
    throw new Error('FirestorePaths: userId must be a non-empty string');
  }
}

export const FirestorePaths = {
  /** users/{uid}: the profile, including onboarding state. */
  user: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId);
  },

  documents: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('documents');
  },
  document: (userId: string, docId: string) =>
    FirestorePaths.documents(userId).doc(docId),

  notes: (userId: string) => FirestorePaths.user(userId).collection('notes'),
  voiceStudySession: (sessionId: string) =>
    db().collection('voiceStudySessions').doc(sessionId),

  generationJobs: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('generationJobs');
  },
  generationJob: (userId: string, jobId: string) =>
    FirestorePaths.generationJobs(userId).doc(jobId),

  quizzes: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('quizzes');
  },
  quiz: (userId: string, quizId: string) =>
    FirestorePaths.quizzes(userId).doc(quizId),

  directories: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('directories');
  },
  directory: (userId: string, dirId: string) =>
    FirestorePaths.directories(userId).doc(dirId),

  directoryItems: (userId: string, dirId: string) =>
    FirestorePaths.directory(userId, dirId).collection('items'),

  directoryItem: (userId: string, dirId: string, itemId: string) =>
    FirestorePaths.directoryItems(userId, dirId).doc(itemId),

  rules: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('rules');
  },
  rule: (userId: string, ruleId: string) =>
    FirestorePaths.rules(userId).doc(ruleId),

  flashcardSets: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('flashcardSets');
  },
  flashcardSet: (userId: string, setId: string) =>
    FirestorePaths.flashcardSets(userId).doc(setId),

  learnedVocabulary: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('learnedVocabulary');
  },
  learnedVocabularyItem: (userId: string, itemId: string) =>
    FirestorePaths.learnedVocabulary(userId).doc(itemId),

  slideDecks: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('slideDecks');
  },
  slideDeck: (userId: string, deckId: string) =>
    FirestorePaths.slideDecks(userId).doc(deckId),

  diagramQuizzes: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('diagramQuizzes');
  },
  diagramQuiz: (userId: string, diagramQuizId: string) =>
    FirestorePaths.diagramQuizzes(userId).doc(diagramQuizId),

  sequenceQuizzes: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('sequenceQuizzes');
  },
  sequenceQuiz: (userId: string, sequenceQuizId: string) =>
    FirestorePaths.sequenceQuizzes(userId).doc(sequenceQuizId),

  matchQuizzes: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('matchQuizzes');
  },
  matchQuiz: (userId: string, matchQuizId: string) =>
    FirestorePaths.matchQuizzes(userId).doc(matchQuizId),

  interactionSessions: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('interactionSessions');
  },
  interactionSession: (userId: string, sessionId: string) =>
    FirestorePaths.interactionSessions(userId).doc(sessionId),

  interactionStats: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('interactionStats');
  },
  interactionStat: (userId: string, statId: string) =>
    FirestorePaths.interactionStats(userId).doc(statId),

  learningEvents: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('learningEvents');
  },
  learningEvent: (userId: string, eventId: string) =>
    FirestorePaths.learningEvents(userId).doc(eventId),

  quizAttempts: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('quizAttempts');
  },
  quizAttempt: (userId: string, attemptId: string) =>
    FirestorePaths.quizAttempts(userId).doc(attemptId),

  quizStats: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('quizStats');
  },
  quizStat: (userId: string, statId: string) =>
    FirestorePaths.quizStats(userId).doc(statId),

  questionStats: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('questionStats');
  },
  questionStat: (userId: string, statId: string) =>
    FirestorePaths.questionStats(userId).doc(statId),

  knowledgeStats: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('knowledgeStats');
  },
  knowledgeStat: (userId: string, statId: string) =>
    FirestorePaths.knowledgeStats(userId).doc(statId),

  flashcardStudySessions: (userId: string) => {
    validateUserId(userId);
    return db()
      .collection('users')
      .doc(userId)
      .collection('flashcardStudySessions');
  },
  flashcardStudySession: (userId: string, sessionId: string) =>
    FirestorePaths.flashcardStudySessions(userId).doc(sessionId),

  statisticsHiddenFailures: (userId: string) => {
    validateUserId(userId);
    return db()
      .collection('users')
      .doc(userId)
      .collection('statisticsHiddenFailures');
  },
  statisticsHiddenFailure: (userId: string, hiddenId: string) =>
    FirestorePaths.statisticsHiddenFailures(userId).doc(hiddenId),

  agentThreads: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('agentThreads');
  },
  agentThread: (userId: string, threadId: string) =>
    FirestorePaths.agentThreads(userId).doc(threadId),
  agentThreadMessages: (userId: string, threadId: string) =>
    FirestorePaths.agentThread(userId, threadId).collection('messages'),
  agentThreadTurns: (userId: string, threadId: string) =>
    FirestorePaths.agentThread(userId, threadId).collection('turns'),
  agentThreadTurn: (userId: string, threadId: string, turnId: string) =>
    FirestorePaths.agentThreadTurns(userId, threadId).doc(turnId),
  agentCheckpointToolCalls: (userId: string, turnKey: string) =>
    FirestorePaths.agentCheckpointTurn(userId, turnKey).collection('toolCalls'),
  agentCheckpoints: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('agentCheckpoints');
  },
  agentCheckpointTurn: (userId: string, turnKey: string) =>
    FirestorePaths.agentCheckpoints(userId).doc(turnKey),
  agentCheckpointDocs: (userId: string, turnKey: string) =>
    FirestorePaths.agentCheckpointTurn(userId, turnKey).collection(
      'checkpoints',
    ),
  agentCheckpointChannelValues: (userId: string, turnKey: string) =>
    FirestorePaths.agentCheckpointTurn(userId, turnKey).collection(
      'channelValues',
    ),
  agentKnowledgeChunks: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('agentKnowledgeChunks');
  },
  agentConversationMemories: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('agentConversationMemories');
  },

  usagePeriods: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('usagePeriods');
  },
  usagePeriod: (userId: string, periodKey: string) =>
    FirestorePaths.usagePeriods(userId).doc(periodKey),

  usageReservations: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('usageReservations');
  },
  usageReservation: (userId: string, reservationId: string) =>
    FirestorePaths.usageReservations(userId).doc(reservationId),

  usageEvents: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('usageEvents');
  },

  usageSummary: (userId: string) => {
    validateUserId(userId);
    return db().collection('users').doc(userId).collection('usageSummary');
  },
  usageSummaryCurrent: (userId: string) => FirestorePaths.usageSummary(userId).doc('current'),

  platformAgentKnowledgeDocuments: () =>
    db().collection('platformAgentKnowledgeDocuments'),
  platformAgentKnowledgeDocument: (docId: string) =>
    FirestorePaths.platformAgentKnowledgeDocuments().doc(docId),
  platformAgentKnowledgeChunks: () =>
    db().collection('platformAgentKnowledgeChunks'),

  platformRuleBlueprints: () => db().collection('platformRuleBlueprints'),
  platformRuleBlueprint: (blueprintId: string) =>
    FirestorePaths.platformRuleBlueprints().doc(blueprintId),
};

import type { ISuggestedAgentPrompt } from './agent-prompt';

export const DEFAULT_AGENT_PROMPT_IDS = {
  summary: 'bp-agent-summarize-documents',
  quiz: 'bp-agent-create-quiz',
  organize: 'bp-agent-organize-library',
};

/** Initial published blueprints; subsequent edits are owned by the platform catalog. */
export const DEFAULT_AGENT_PROMPTS: readonly ISuggestedAgentPrompt[] = [
  {
    id: DEFAULT_AGENT_PROMPT_IDS.summary,
    name: 'Summarize documents',
    description: 'Bring the key ideas from the current context together.',
    version: 1,
    content:
      'Summarize the document or directory attached as the current UI context. Read the actual source documents first. Explain the key ideas, connections and a useful next step. If there is no document or directory context, ask which documents or directory to summarize before proceeding. Respect any extra instructions for this run.',
  },
  {
    id: DEFAULT_AGENT_PROMPT_IDS.quiz,
    name: 'Create a quiz',
    description: 'Turn your documents into practice questions.',
    version: 1,
    content:
      'Help me create a quiz from the current document or directory context. If no source is attached, ask which document or directory to use. Inspect the completed source documents, ask for missing quiz preferences, and follow the normal generation limits and credit estimates. Create the quiz using the supported artifact tools, then show its result card. Respect any extra instructions for this run.',
  },
  {
    id: DEFAULT_AGENT_PROMPT_IDS.organize,
    name: 'Organize library',
    description: 'Prepare a reviewable plan for the attached directory.',
    version: 1,
    content:
      'Help me organize my library. By default, inspect the directory attached as the current UI context and its descendants. If the context is a document, a prompt, or no directory is attached, ask which directory to organize before preparing a plan. Extra instructions may explicitly choose a different directory or the whole library. Read the actual directory contents and relevant documents. Propose a clear organization using propose_library_changes, including any new destination directories and all document or artifact moves in one reviewable proposal. Preserve IDs, content and source links. Do not regenerate documents or artifacts to move them. Include permanent deletions only when I explicitly ask for them, and list cascading artifact deletions. Nothing is applied until I use the approval control in the proposal card; a chat reply saying yes is not approval.',
  },
];

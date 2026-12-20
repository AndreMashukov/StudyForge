/**
 * Release pipeline constants. See docs/adr/009-llm-proposed-release-plan.md.
 */

export const PROJECT_ID = process.env.RELEASE_FIREBASE_PROJECT || 'study-forge-202604';
export const REGION = 'asia-east1';
/** Numeric project id — pins the compute SA and Google service agents an LLM grant may name. */
export const PROJECT_NUMBER = process.env.RELEASE_PROJECT_NUMBER || '853327102927';

/** MiniMax serves the Anthropic Messages API at {baseURL}/v1/messages. */
export const LLM_BASE_URL = process.env.ANTHROPIC_BASE_URL || 'https://api.minimax.io/anthropic';
export const LLM_MODEL = process.env.ANTHROPIC_MODEL || 'MiniMax-M3.1-Flash';
export const LLM_TIMEOUT_MS = 90_000;
/** Bound the full stream so all three attempts fit within the plan job's 20-minute limit. */
export const LLM_STREAM_TIMEOUT_MS = 240_000;
/** One initial attempt plus two retries (network failure, unparseable reply or invalid plan). */
export const LLM_MAX_ATTEMPTS = 3;
/** MiniMax reasons before answering; a large diff can spend 8k tokens on thinking alone. */
export const LLM_MAX_TOKENS = 16_000;
/** Extra warnings are dropped, not rejected — they're informational and shouldn't fail a release. */
export const LLM_MAX_WARNINGS = 5;

export const FIREBASE_CLI = './node_modules/.bin/firebase';

export const MIGRATIONS_DIR = 'scripts/migrations';
export const WORKSPACE_AGENT_KNOWLEDGE_PATH = 'docs/workspace-agent-knowledge-base.md';

/** Firestore collections (Admin SDK only; no client rule matches them, so clients are denied). */
export const LEDGER_COLLECTION = '_releaseMigrations';
export const LEDGER_META_DOC = '_releaseMeta/migrationLedger';

/**
 * These files can change how every codebase is built.
 * Root package.json and yarn.lock changes are checked in root-dependencies.ts.
 */
export const FORCE_ALL_FUNCTION_PATHS = [
  'functions/esbuild.config.mjs',
  'functions/esbuild.externals.mjs',
];

/**
 * Root packages that build or deploy functions. The source comparison uses the same
 * installed toolchain on both sides, so a change to any of these selects all functions.
 */
export const FUNCTION_TOOLCHAIN_PACKAGES = ['esbuild', 'typescript', 'nx', 'firebase-tools'];

export const RULES_FILES = {
  firestoreRules: 'firestore.rules',
  firestoreIndexes: 'firestore.indexes.json',
  storageRules: 'storage.rules',
} as const;

/** Lockfiles and build output are noise for the LLM; their effect is already captured deterministically. */
export const DIFF_EXCLUDE = [
  /(^|\/)yarn\.lock$/,
  /(^|\/)package-lock\.json$/,
  /^dist\//,
  /(^|\/)lib\//,
  /\.snap$/,
  /\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf)$/i,
  /^\.DS_Store$|\/\.DS_Store$/,
  /^mobile-capture\/\.expo\//,
];
export const DIFF_MAX_CHARS_PER_FILE = 6_000;
export const DIFF_MAX_CHARS_TOTAL = 120_000;

/**
 * The only IAM grants the LLM may propose. Each role is tied to one resource type and
 * is a resource-level binding — the deploy identity never needs project IAM admin.
 */
export const LLM_IAM_ALLOWLIST = {
  'roles/run.invoker': 'function',
  'roles/cloudtasks.enqueuer': 'taskQueue',
  'roles/pubsub.publisher': 'pubsubTopic',
} as const;

export const LLM_IAM_ROLES = ['roles/run.invoker', 'roles/cloudtasks.enqueuer', 'roles/pubsub.publisher'] as const;
export type AllowlistedRole = (typeof LLM_IAM_ROLES)[number];
export type IamResourceType = (typeof LLM_IAM_ALLOWLIST)[AllowlistedRole];

#!/usr/bin/env node
/**
 * Delete the stored LLM generation settings, now that generation steps are
 * tuned in code only (ADR 022).
 *
 * The admin "Generation settings" screen saved `adminSettings/llmGeneration`:
 * global values, stored profiles and every generation step. Saved values beat
 * the code seeds, so the document pins old values and code changes stop taking
 * effect. The new functions never read it, so it is dead data.
 *
 * Dry run (the default) is a report: for every stored field it prints the
 * stored value next to the code default it was layered on, and marks it
 * `same` or `DIFFERS`. Look at the `DIFFERS` lines before `--write`; any value
 * worth keeping has to be copied into the code seeds first, because `--write`
 * deletes the document. Safe to re-run: a missing document is a no-op.
 *
 * The defaults below are a frozen copy of the code seeds the stored values
 * were layered on. They are NOT imported, so this script keeps working after
 * the seeds in `@shared-types` change.
 *
 * @release-phase post-functions
 *
 * Usage:
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/delete-llm-generation-settings.ts
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/delete-llm-generation-settings.ts --write
 *   npx tsx scripts/migrations/delete-llm-generation-settings.ts --emulator [--write]
 *
 * Uses application default credentials.
 */
import admin from 'firebase-admin';

const SETTINGS_PATH = 'adminSettings/llmGeneration';

type Scalar = number | boolean;
type Fields = Record<string, Scalar | undefined>;

const CODE_GLOBAL: Fields = {
  requestTimeoutMs: 120_000,
  maxOutputTokens: 16_384,
  temperature: 0.4,
  topK: 40,
  topP: 0.95,
  disableReasoning: false,
};

const CODE_PROFILES: Record<string, Fields> = {
  structuredArtifact: {
    temperature: 0.4,
    maxOutputTokens: 16_384,
    disableReasoning: true,
  },
  explanatoryChat: {
    temperature: 0.7,
    maxOutputTokens: 8192,
    disableReasoning: false,
  },
  longformContent: {
    temperature: 0.7,
    maxOutputTokens: 16_384,
    disableReasoning: true,
  },
  faithfulEdit: { temperature: 0.5, maxOutputTokens: 16_384 },
  deterministicUtility: { temperature: 0.2, maxOutputTokens: 8192 },
};

const CODE_FLOWS: Record<string, Fields> = {
  sequenceQuiz: {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  matchQuiz: {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  'diagramQuiz.plan': {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  'diagramQuiz.batch': {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  'diagramQuiz.agent': {
    maxOutputTokens: 32_768,
    temperature: 0.2,
    disableReasoning: false,
  },
  documentFromScreenshot: {
    maxOutputTokens: 32_768,
    temperature: 0.7,
    disableReasoning: true,
  },
  'slideDeck.imageBrief': {
    maxOutputTokens: 4096,
    temperature: 0.7,
    disableReasoning: true,
  },
  'flashcards.plan': {
    maxOutputTokens: 8192,
    temperature: 0.4,
    disableReasoning: true,
  },
  'flashcards.batch': {
    maxOutputTokens: 12_288,
    temperature: 0.4,
    disableReasoning: true,
  },
  'flashcards.languageClassify': {
    maxOutputTokens: 1024,
    temperature: 0.1,
    disableReasoning: true,
  },
  sourceDocumentEnhancement: {
    maxOutputTokens: 32_768,
    temperature: 0.2,
    disableReasoning: false,
  },
  ruleGeneration: {
    maxOutputTokens: 8192,
    temperature: 0.5,
    disableReasoning: false,
  },
  'screenshot.compliance': {
    maxOutputTokens: 8192,
    temperature: 0.2,
    disableReasoning: true,
  },
  'screenshot.refine': {
    maxOutputTokens: 16_384,
    temperature: 0.3,
    disableReasoning: true,
  },
};

const FIELD_NAMES = [
  'requestTimeoutMs',
  'maxOutputTokens',
  'temperature',
  'topK',
  'topP',
  'disableReasoning',
  'thinkingBudget',
];

function parseArgs(): { write: boolean; useEmulator: boolean } {
  const args = process.argv.slice(2);
  return {
    write: args.includes('--write'),
    useEmulator: args.includes('--emulator'),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function show(value: unknown): string {
  return value === undefined ? '(unset)' : String(value);
}

interface IReportCounts {
  same: number;
  differs: number;
}

/**
 * Prints one line per stored field and returns how many matched the code.
 * `code` is the code default the stored value was layered on; a field the
 * code does not set falls back to `fallback` (the global value for steps).
 */
function reportFields(
  title: string,
  stored: unknown,
  code: Fields | undefined,
  fallback: Fields,
): IReportCounts {
  const counts: IReportCounts = { same: 0, differs: 0 };
  if (!isRecord(stored)) return counts;

  const lines: string[] = [];
  for (const name of FIELD_NAMES) {
    const value = stored[name];
    if (value === undefined) continue;
    const expected = code?.[name] ?? fallback[name];
    if (value === expected) {
      counts.same += 1;
      lines.push(`    same     ${name} = ${show(value)}`);
    } else {
      counts.differs += 1;
      lines.push(
        `    DIFFERS  ${name}: stored ${show(value)}, code ${show(expected)}`,
      );
    }
  }
  console.log(`  ${title}${code ? '' : '  (no longer a code id)'}`);
  console.log(lines.length > 0 ? lines.join('\n') : '    (no fields)');
  return counts;
}

function reportGroup(
  heading: string,
  stored: unknown,
  codeById: Record<string, Fields>,
  fallback: Fields,
): IReportCounts {
  const total: IReportCounts = { same: 0, differs: 0 };
  if (!isRecord(stored) || Object.keys(stored).length === 0) {
    console.log(`${heading}: none stored\n`);
    return total;
  }
  console.log(`${heading}:`);
  for (const [id, value] of Object.entries(stored)) {
    const counts = reportFields(id, value, codeById[id], fallback);
    total.same += counts.same;
    total.differs += counts.differs;
  }
  console.log('');
  return total;
}

async function main(): Promise<void> {
  const { write, useEmulator } = parseArgs();
  if (useEmulator && !process.env.FIRESTORE_EMULATOR_HOST) {
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  }
  const projectId =
    process.env.GCLOUD_PROJECT ??
    process.env.GCP_PROJECT ??
    'study-forge-202604';
  if (!admin.apps.length) admin.initializeApp({ projectId });
  const db = admin.firestore();

  console.log(
    `Delete LLM generation settings (${write ? 'WRITE' : 'DRY RUN'}) — project ${projectId}${useEmulator ? ' (emulator)' : ''}\n`,
  );

  const ref = db.doc(SETTINGS_PATH);
  const snapshot = await ref.get();
  if (!snapshot.exists) {
    console.log(`${SETTINGS_PATH}: nothing stored. Nothing to delete.`);
    return;
  }

  const data = snapshot.data();
  console.log(
    `${SETTINGS_PATH}: last saved ${show(String(data?.updatedAt ?? '(unknown)'))} by ${show(data?.updatedBy)}\n`,
  );

  const global = reportFields('global', data, CODE_GLOBAL, CODE_GLOBAL);
  console.log('');
  const profiles = reportGroup(
    'profiles',
    data?.profiles,
    CODE_PROFILES,
    CODE_GLOBAL,
  );
  const flows = reportGroup('steps', data?.flows, CODE_FLOWS, CODE_GLOBAL);

  const same = global.same + profiles.same + flows.same;
  const differs = global.differs + profiles.differs + flows.differs;
  console.log(
    `Summary: ${same} stored field(s) equal the code, ${differs} DIFFER.`,
  );

  if (!write) {
    console.log(
      differs > 0
        ? 'Copy any DIFFERS value you want to keep into the code seeds, then re-run with --write.'
        : 'Nothing differs from the code, so deleting loses no tuning. Re-run with --write.',
    );
    return;
  }

  await ref.delete();
  console.log(`\nDeleted ${SETTINGS_PATH}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

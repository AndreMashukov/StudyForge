#!/usr/bin/env node
/**
 * Bring stored screenshot LLM flow settings up to the new code defaults.
 *
 * The admin generation-settings form saves every flow's current values, so a
 * saved settings document pins the old defaults and stored values win over
 * code defaults. The screenshot rule check then keeps running out of output
 * tokens while reasoning, and the new screenshot pipeline fails documents
 * when that check or the rule rewrite cannot finish.
 *
 * In `adminSettings/llmGeneration`, replaces only fields that still hold the
 * old defaults:
 * - flows["screenshot.compliance"].maxOutputTokens 1024 → 8192
 * - flows["screenshot.compliance"].disableReasoning false → true
 * - flows["screenshot.refine"].disableReasoning false → true
 * Missing fields already resolve to the code defaults and are left alone, as
 * is any other value an admin chose. Safe to re-run.
 *
 * @release-phase pre-functions
 *
 * Usage:
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/update-screenshot-flow-reasoning-defaults.ts
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/update-screenshot-flow-reasoning-defaults.ts --write
 *   npx tsx scripts/migrations/update-screenshot-flow-reasoning-defaults.ts --emulator [--write]
 *
 * Default mode is dry-run (reads only, prints what it would change). Pass
 * --write to apply. Uses application default credentials.
 */
import admin from 'firebase-admin';
import { DEFAULT_LLM_GENERATION_FLOWS } from '../../libs/shared-types/src/llm-generation-flows';

const SETTINGS_PATH = 'adminSettings/llmGeneration';
const UPDATED_BY = 'update-screenshot-flow-reasoning-defaults';

interface IFlowFieldUpdate {
  flowId: 'screenshot.compliance' | 'screenshot.refine';
  field: 'maxOutputTokens' | 'disableReasoning';
  previousDefault: number | boolean;
}

const UPDATES: IFlowFieldUpdate[] = [
  {
    flowId: 'screenshot.compliance',
    field: 'maxOutputTokens',
    previousDefault: 1024,
  },
  {
    flowId: 'screenshot.compliance',
    field: 'disableReasoning',
    previousDefault: false,
  },
  {
    flowId: 'screenshot.refine',
    field: 'disableReasoning',
    previousDefault: false,
  },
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
    `Screenshot flow defaults (${write ? 'WRITE' : 'DRY RUN'}) — project ${projectId}${useEmulator ? ' (emulator)' : ''}\n`,
  );

  const ref = db.doc(SETTINGS_PATH);
  const changed = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const flows = snapshot.exists ? snapshot.get('flows') : undefined;
    if (!isRecord(flows)) {
      console.log(
        `  ${SETTINGS_PATH} has no stored flows; code defaults apply`,
      );
      return 0;
    }

    // Flow IDs contain dots, so build field paths segment by segment.
    const fieldUpdates: Array<[admin.firestore.FieldPath, number | boolean]> =
      [];
    for (const { flowId, field, previousDefault } of UPDATES) {
      const flow = flows[flowId];
      const stored = isRecord(flow) ? flow[field] : undefined;
      const next = DEFAULT_LLM_GENERATION_FLOWS[flowId][field];
      const label = `flows["${flowId}"].${field}`;
      if (stored !== previousDefault || next === undefined) {
        console.log(`  keep ${label} = ${String(stored ?? '(unset)')}`);
        continue;
      }
      console.log(
        `  ${write ? 'set' : 'would set'} ${label} ${String(stored)} → ${String(next)}`,
      );
      fieldUpdates.push([
        new admin.firestore.FieldPath('flows', flowId, field),
        next,
      ]);
    }

    if (write && fieldUpdates.length > 0) {
      const [first, ...rest] = fieldUpdates;
      transaction.update(
        ref,
        first[0],
        first[1],
        ...rest.flat(),
        'updatedAt',
        admin.firestore.FieldValue.serverTimestamp(),
        'updatedBy',
        UPDATED_BY,
      );
    }
    return fieldUpdates.length;
  });

  console.log(
    `\n${SETTINGS_PATH}: ${write ? 'updated' : 'to update'} ${changed} field(s)`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

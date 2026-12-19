#!/usr/bin/env node
/**
 * Give every usage limits setup a `scratchPadTranscription` feature policy (ADR
 * 026). A setup without one is read as disabled, so without this migration paid
 * plans would not get spoken answers.
 *
 * Writes `featurePolicies.scratchPadTranscription` only where it is missing:
 * - disabled on the Free setup (marked `isFreePlan`, named "Free", or used by
 *   the default registration group),
 * - enabled on every other setup,
 * both at 0 credits. Safe to re-run.
 *
 * @release-phase pre-functions
 * @release-required
 *
 * Usage:
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/add-scratch-pad-transcription-feature-policies.ts
 *   GCLOUD_PROJECT=study-forge-202604 npx tsx scripts/migrations/add-scratch-pad-transcription-feature-policies.ts --write
 *   npx tsx scripts/migrations/add-scratch-pad-transcription-feature-policies.ts --emulator [--write]
 *
 * Default mode is dry-run (reads only, prints what it would change). Pass
 * --write to apply. Uses application default credentials.
 */
import admin from 'firebase-admin';
import { DEFAULT_USAGE_CREDIT_COSTS } from '../../libs/shared-types/src/usage-limits';

const KIND = 'scratchPadTranscription';
const UPDATED_BY = 'add-scratch-pad-transcription-feature-policies';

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

async function freeSetupIds(
  db: admin.firestore.Firestore,
): Promise<Set<string>> {
  const ids = new Set<string>();
  const groups = await db
    .collection('userGroups')
    .where('isDefaultRegistrationGroup', '==', true)
    .get();
  for (const group of groups.docs) {
    const setupId = group.get('usageLimitsSetupId');
    if (typeof setupId === 'string' && setupId.trim()) ids.add(setupId.trim());
  }
  return ids;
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
    `Spoken answer feature policies (${write ? 'WRITE' : 'DRY RUN'}) — project ${projectId}${useEmulator ? ' (emulator)' : ''}\n`,
  );

  const freeIds = await freeSetupIds(db);
  const snapshot = await db.collection('usageLimitsSetups').get();
  let added = 0;
  let present = 0;

  for (const doc of snapshot.docs) {
    const policies = doc.get('featurePolicies');
    if (isRecord(policies) && isRecord(policies[KIND])) {
      present += 1;
      continue;
    }
    const name = doc.get('name');
    const isFree =
      doc.get('isFreePlan') === true ||
      freeIds.has(doc.id) ||
      (typeof name === 'string' && name.trim().toLowerCase() === 'free');
    const policy = {
      enabled: !isFree,
      creditCost: DEFAULT_USAGE_CREDIT_COSTS[KIND],
    };
    added += 1;
    const label = `usageLimitsSetups/${doc.id} (${typeof name === 'string' ? name : 'unnamed'})`;
    if (!write) {
      console.log(
        `  would set ${label} ${KIND} → ${policy.enabled ? 'enabled' : 'disabled'}`,
      );
      continue;
    }
    await doc.ref.update({
      [`featurePolicies.${KIND}`]: policy,
      updatedAt: new Date().toISOString(),
      updatedBy: UPDATED_BY,
    });
    console.log(
      `  set ${label} ${KIND} → ${policy.enabled ? 'enabled' : 'disabled'}`,
    );
  }

  console.log(
    `\nusageLimitsSetups: scanned ${snapshot.size}, ${write ? 'added' : 'to add'} ${added}, already set ${present}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

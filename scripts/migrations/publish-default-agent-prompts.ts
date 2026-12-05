/**
 * Publish the three default workspace agent prompts for every account.
 * Creates missing blueprints only; never overwrites an admin edit or re-publishes
 * an archived blueprint. Safe to re-run. Dry-run by default; apply with --write.
 *
 * @release-phase pre-functions
 *
 * GCLOUD_PROJECT=<project> npx tsx scripts/migrations/publish-default-agent-prompts.ts [--write]
 * Add --emulator for local Firestore. No per-account copies are created.
 */
import admin from 'firebase-admin';
import { DEFAULT_AGENT_PROMPTS } from '../../libs/shared-types/src/default-agent-prompts';

async function main(): Promise<void> {
  const write = process.argv.includes('--write');
  if (process.argv.includes('--emulator')) {
    process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
  }
  const projectId =
    process.env.GCLOUD_PROJECT ??
    process.env.GCP_PROJECT ??
    'study-forge-202604';
  if (!admin.apps.length) admin.initializeApp({ projectId });
  const db = admin.firestore();
  console.log(
    `${write ? 'WRITE' : 'DRY RUN'}: default agent prompts in ${projectId}`,
  );
  for (const prompt of DEFAULT_AGENT_PROMPTS) {
    const ref = db.collection('platformRuleBlueprints').doc(prompt.id);
    if (!write) {
      console.log(
        `${(await ref.get()).exists ? 'Keep' : 'Would publish'} ${prompt.id}`,
      );
      continue;
    }
    const created = await db.runTransaction(async (transaction) => {
      if ((await transaction.get(ref)).exists) return false;
      const now = new Date().toISOString();
      transaction.create(ref, {
        ...prompt,
        color: 'purple',
        applicableTo: ['agent'],
        tags: ['agent', 'default'],
        status: 'published',
        createdAt: now,
        updatedAt: now,
        publishedAt: now,
        createdBy: 'publish-default-agent-prompts',
        publishedBy: 'publish-default-agent-prompts',
      });
      return true;
    });
    console.log(`${created ? 'Published' : 'Kept existing'} ${prompt.id}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

/**
 * Publish account.snapshot.updated for every user with users/{uid}/billing/current,
 * so sf-support has a current account row, stamped with period_key, for billing
 * tickets (gap S1). The period_key producer is already deployed; run once.
 * @release-phase post-functions
 */
import {
  applicationDefault,
  deleteApp,
  initializeApp,
} from 'firebase-admin/app';
import {
  FieldPath,
  getFirestore,
  type Firestore,
} from 'firebase-admin/firestore';
import {
  readAccountSnapshot,
  type IAccountSnapshotEvent,
} from '../../functions/src/triggers/account-snapshot';
import { buildUsagePeriodKey } from '../../libs/shared-types/src/usage-limits';

const PAGE_SIZE = 500;
const FIRESTORE_EMULATOR = '127.0.0.1:8080';
const PUBSUB_ORIGIN = 'https://pubsub.googleapis.com';

interface IBackfillArgs {
  write: boolean;
  emulator: boolean;
  userId?: string;
}

export function parseBackfillArgs(args: string[]): IBackfillArgs {
  const options: IBackfillArgs = { write: false, emulator: false };
  for (const arg of args) {
    if (arg === '--write') {
      options.write = true;
    } else if (arg === '--emulator') {
      options.emulator = true;
    } else if (arg.startsWith('--user-id=')) {
      const userId = arg.slice('--user-id='.length);
      if (!userId.trim() || userId.includes('/') || options.userId) {
        throw new Error('Supply one non-empty document ID with --user-id.');
      }
      options.userId = userId;
    } else {
      throw new Error(
        'Supported flags are --write, --emulator and --user-id=<uid>.',
      );
    }
  }
  return options;
}

export function getPubSubOrigin(
  firestoreHost?: string,
  pubsubHost?: string,
): string {
  if (!firestoreHost && !pubsubHost) {
    return PUBSUB_ORIGIN;
  }
  if (!firestoreHost || !pubsubHost) {
    throw new Error(
      'Emulator writes require both FIRESTORE_EMULATOR_HOST and PUBSUB_EMULATOR_HOST.',
    );
  }
  const endpoint = new URL(`http://${pubsubHost}`);
  if (endpoint.host !== pubsubHost || !endpoint.port) {
    throw new Error('Set PUBSUB_EMULATOR_HOST to the emulator host and port.');
  }
  return endpoint.origin;
}

type PublishSnapshot = (payload: IAccountSnapshotEvent) => Promise<void>;

export async function runAccountSnapshotBackfill(
  db: Firestore,
  userId?: string,
  publish?: PublishSnapshot,
) {
  const summary = {
    scanned: 0,
    withBillingDocument: 0,
    eligible: 0,
    withCurrentUsageDocument: 0,
    published: 0,
    readErrors: 0,
    publishErrors: 0,
  };

  async function processUser(
    uid: string,
  ): Promise<IAccountSnapshotEvent | undefined> {
    const now = new Date();
    const snapshot = await readAccountSnapshot(
      db,
      uid,
      now,
      buildUsagePeriodKey(now),
    ).catch(() => null);
    if (!snapshot) {
      summary.readErrors += 1;
      return;
    }
    if (!userId && !snapshot.hasBillingDocument) {
      return;
    }
    summary.withBillingDocument += Number(snapshot.hasBillingDocument);
    summary.eligible += 1;
    summary.withCurrentUsageDocument += Number(snapshot.hasUsageDocument);
    if (publish) {
      try {
        await publish(snapshot.payload);
        summary.published += 1;
      } catch {
        summary.publishErrors += 1;
      }
    }
    return snapshot.payload;
  }

  if (userId) {
    summary.scanned = 1;
    const targetPayload = await processUser(userId);
    return { summary, targetPayload };
  }

  const users = db
    .collection('users')
    .orderBy(FieldPath.documentId())
    .select()
    .limit(PAGE_SIZE);
  let cursor: string | undefined;
  while (true) {
    const query = cursor ? users.startAfter(cursor) : users;
    const page = await query.get().catch(() => null);
    if (!page) {
      summary.readErrors += 1;
      break;
    }
    const lastUser = page.docs.at(-1);
    if (!lastUser) {
      break;
    }
    summary.scanned += page.size;
    const billingRefs = page.docs.map((user) =>
      user.ref.collection('billing').doc('current'),
    );
    const billingDocs = await db.getAll(...billingRefs).catch(() => null);
    if (billingDocs) {
      for (const [index, user] of page.docs.entries()) {
        if (billingDocs[index]?.exists) {
          await processUser(user.id);
        }
      }
    } else {
      summary.readErrors += page.size;
    }
    if (page.size < PAGE_SIZE) {
      break;
    }
    cursor = lastUser.id;
  }
  return { summary };
}

async function main(): Promise<void> {
  const options = parseBackfillArgs(process.argv.slice(2));
  if (options.emulator) {
    process.env.FIRESTORE_EMULATOR_HOST ||= FIRESTORE_EMULATOR;
  }
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  const origin = options.write
    ? getPubSubOrigin(firestoreHost, process.env.PUBSUB_EMULATOR_HOST)
    : undefined;
  const projectId =
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    (firestoreHost ? 'demo-study-forge' : undefined);
  if (!projectId) {
    throw new Error('Set GCLOUD_PROJECT to the target Google Cloud project.');
  }

  const credential = applicationDefault();
  const app = initializeApp({ projectId, credential });
  const publish: PublishSnapshot | undefined = origin
    ? async (payload) => {
        const headers = new Headers({ 'Content-Type': 'application/json' });
        if (!firestoreHost) {
          const token = await credential.getAccessToken();
          headers.set('Authorization', `Bearer ${token.access_token}`);
        }
        const response = await fetch(
          `${origin}/v1/projects/${encodeURIComponent(projectId)}/topics/support-events:publish`,
          {
            method: 'POST',
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(30_000),
            body: JSON.stringify({
              messages: [
                {
                  data: Buffer.from(JSON.stringify(payload)).toString('base64'),
                  attributes: { event_type: payload.event_type },
                },
              ],
            }),
          },
        );
        await response.body?.cancel();
        if (!response.ok) {
          throw new Error(
            `Pub/Sub publish failed with HTTP ${response.status}.`,
          );
        }
      }
    : undefined;

  try {
    const result = await runAccountSnapshotBackfill(
      getFirestore(app),
      options.userId,
      publish,
    );
    console.log(
      JSON.stringify({
        mode: options.write ? 'write' : 'dry-run',
        ...result.summary,
      }),
    );
    if (!options.write && result.targetPayload) {
      console.log(JSON.stringify(result.targetPayload, null, 2));
    }
    if (result.summary.readErrors || result.summary.publishErrors) {
      process.exitCode = 1;
    }
  } finally {
    await deleteApp(app);
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error
        ? error.message
        : 'Account snapshot backfill failed.',
    );
    process.exitCode = 1;
  });
}

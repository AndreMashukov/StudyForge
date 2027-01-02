import { buildUsagePeriodKey } from '@shared-types/usage-limits';
import { GoogleAuth } from 'google-auth-library';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onMessagePublished } from 'firebase-functions/v2/pubsub';
import { readAccountSnapshot, stringField } from './account-snapshot';
import { readBillingEvidence, unavailableBillingEvidence } from './billing-evidence';
import { supportEventContractErrors } from './support-event-contract';

const SUPPORT_EVENTS_TOPIC = 'support-events';

type JsonMap = Record<string, unknown>;

function asObject(value: unknown): JsonMap {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonMap)
    : {};
}

export async function commandSubmittedPayload(
  commandId: string,
  data: JsonMap,
  now = new Date(),
  db?: Firestore,
): Promise<JsonMap> {
  const payload = asObject(data.payload);
  const userId = String(data.userId ?? '');
  const event: JsonMap = {
    v: 1,
    event_type: 'command.submitted',
    write_id: String(data.write_id ?? ''),
    command_id: commandId,
    type: String(data.type ?? ''),
    user_id: userId,
    user_email: String(data.userEmail ?? ''),
    payload,
  };
  // Every ticket carries evidence, whatever category the user picked: sf-support
  // triages the text and may draft a billing reply for a ticket filed as a bug.
  if (event.type === 'CreateTicket' && userId) {
    try {
      event.billing_evidence = await readBillingEvidence(db ?? getFirestore(), userId, now);
    } catch {
      logger.warn('Support billing evidence unavailable for ticket', commandId);
      event.billing_evidence = unavailableBillingEvidence(now);
    }
  }
  return event;
}

async function publishSupportEvent(payload: JsonMap): Promise<void> {
  const violations = supportEventContractErrors(payload);
  if (violations.length > 0) {
    // Publish anyway: sf-support rejects the event on receipt, so it is kept
    // in the dead-letter topic and alerts, instead of being lost here.
    logger.error('support-cdc event violates the support event contract', {
      event_type: payload.event_type,
      violations,
    });
  }
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    logger.info('support-cdc skip Pub/Sub in emulator', payload.event_type);
    return;
  }
  const project =
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT;
  if (!project) {
    throw new Error('GCP project is missing');
  }
  const auth = new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/pubsub'],
  });
  const client = await auth.getClient();
  const data = Buffer.from(JSON.stringify(payload)).toString('base64');
  await client.request({
    url: `https://pubsub.googleapis.com/v1/projects/${project}/topics/${SUPPORT_EVENTS_TOPIC}:publish`,
    method: 'POST',
    data: {
      messages: [
        {
          data,
          attributes: {
            event_type: String(payload.event_type ?? ''),
          },
        },
      ],
    },
  });
}

const BILLING_FIELDS = [
  'subscriptionStatus',
  'billingStatus',
  'subscriptionUsageLimitsSetupId',
  'subscriptionCurrentPeriodEnd',
  'cancelAtPeriodEnd',
  'payAsYouGoEnabled',
] as const;

export function billingFieldsChanged(
  before: FirebaseFirestore.DocumentData | undefined,
  after: FirebaseFirestore.DocumentData | undefined,
): boolean {
  return BILLING_FIELDS.some(
    (field) =>
      JSON.stringify(before?.[field] ?? null) !==
      JSON.stringify(after?.[field] ?? null),
  );
}

export function spentCreditsChanged(
  before: FirebaseFirestore.DocumentData | undefined,
  after: FirebaseFirestore.DocumentData | undefined,
): boolean {
  return (before?.spentCredits ?? null) !== (after?.spentCredits ?? null);
}

export function userGroupChanged(
  before: FirebaseFirestore.DocumentData | undefined,
  after: FirebaseFirestore.DocumentData | undefined,
): boolean {
  return (
    stringField(before, 'userGroupId') !== stringField(after, 'userGroupId')
  );
}

export async function accountSnapshotPayload(
  userId: string,
  db = getFirestore(),
): Promise<JsonMap | null> {
  const now = new Date();
  const snapshot = await readAccountSnapshot(
    db,
    userId,
    now,
    buildUsagePeriodKey(now),
  );
  return snapshot?.payload ?? null;
}

export const accountSnapshotFromBilling = onDocumentWritten(
  {
    document: 'users/{userId}/billing/{billingId}',
    region: 'asia-east1',
  },
  async (event) => {
    const userId = event.params.userId;
    if (!userId || event.params.billingId !== 'current') {
      return;
    }
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after || !billingFieldsChanged(before, after)) {
      return;
    }
    const payload = await accountSnapshotPayload(userId);
    if (!payload) {
      return;
    }
    await publishSupportEvent(payload);
    logger.info(
      'support-cdc published account.snapshot.updated from billing',
      userId,
    );
  },
);

export const accountSnapshotFromUser = onDocumentWritten(
  {
    document: 'users/{userId}',
    region: 'asia-east1',
  },
  async (event) => {
    const userId = event.params.userId;
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!userId || !after || !userGroupChanged(before, after)) {
      return;
    }
    const payload = await accountSnapshotPayload(userId);
    if (!payload) {
      return;
    }
    await publishSupportEvent(payload);
    logger.info('support-cdc published account.snapshot.updated', userId);
  },
);

export const accountSnapshotFromUsage = onDocumentWritten(
  {
    document: 'users/{userId}/usagePeriods/{periodKey}',
    region: 'asia-east1',
  },
  async (event) => {
    const userId = event.params.userId;
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!userId || !after || !spentCreditsChanged(before, after)) {
      return;
    }
    const payload = await accountSnapshotPayload(userId);
    if (!payload) {
      return;
    }
    await publishSupportEvent(payload);
    logger.info(
      'support-cdc published account.snapshot.updated from usage',
      userId,
    );
  },
);

export const supportCommandCdc = onDocumentWritten(
  {
    document: 'supportCommands/{commandId}',
    region: 'asia-east1',
  },
  async (event) => {
    const data = event.data?.after?.data();
    const commandId = event.params.commandId;
    if (!data || !commandId) {
      return;
    }
    if (event.data?.before?.exists) {
      return;
    }
    const payload = await commandSubmittedPayload(commandId, data);
    await publishSupportEvent(payload);
    logger.info('support-cdc published command.submitted', commandId);
  },
);

function leanWriteIdChanged(
  existing: FirebaseFirestore.DocumentData | undefined,
  writeId: string,
): boolean {
  if (!existing) {
    return true;
  }
  return String(existing.write_id ?? '') !== writeId;
}

async function projectAskCompleted(payload: JsonMap): Promise<void> {
  const commandId = String(payload.command_id ?? '');
  const writeId = String(payload.write_id ?? '');
  if (!commandId) {
    return;
  }
  const ref = getFirestore().collection('supportAskResults').doc(commandId);
  const snap = await ref.get();
  if (!leanWriteIdChanged(snap.data(), writeId)) {
    return;
  }
  const existingData = snap.data();
  const doc: JsonMap = {
    userId: payload.user_id ?? '',
    query: payload.query ?? '',
    enoughContext: Boolean(payload.enough_context),
    answer: payload.answer ?? null,
    citations: Array.isArray(payload.citations) ? payload.citations : [],
    noAnswerReason: payload.no_answer_reason ?? null,
    status: payload.status ?? 'completed',
    write_id: writeId,
  };
  if (payload.resolution != null && payload.resolution !== '') {
    doc.resolution = payload.resolution;
  }
  if (payload.resolved_at) {
    doc.resolvedAt = payload.resolved_at;
  }
  if (payload.ticket_id) {
    doc.ticketId = payload.ticket_id;
  }
  doc.createdAt = existingData?.createdAt ?? payload.created_at ?? null;
  await ref.set(doc);
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  for (const raw of messages) {
    const message = asObject(raw);
    const messageId = String(message.id ?? '');
    if (!messageId) {
      continue;
    }
    await ref
      .collection('messages')
      .doc(messageId)
      .set({
        authorType: message.author_type ?? '',
        authorId: message.author_id ?? null,
        body: message.body ?? '',
        createdAt: message.created_at ?? null,
        write_id: writeId,
      });
  }
}

const TICKET_PREVIEW_MAX = 120;

function ticketActivityFromPayload(payload: JsonMap): {
  updatedAt: string | null;
  lastMessagePreview: string | null;
} {
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  let latestCreated: string | null = null;
  let latestBody = '';
  for (const raw of messages) {
    const message = asObject(raw);
    const createdAt = String(message.created_at ?? '');
    if (!createdAt) {
      continue;
    }
    if (!latestCreated || createdAt > latestCreated) {
      latestCreated = createdAt;
      latestBody = String(message.body ?? '');
    }
  }
  const fallbackCreated = payload.created_at
    ? String(payload.created_at)
    : null;
  const updatedAt = latestCreated ?? fallbackCreated;
  const trimmed = latestBody.trim();
  const lastMessagePreview = trimmed
    ? trimmed.slice(0, TICKET_PREVIEW_MAX)
    : null;
  return { updatedAt, lastMessagePreview };
}

export async function projectTicketUpdated(payload: JsonMap): Promise<void> {
  const ticketId = String(payload.ticket_id ?? '');
  const writeId = String(payload.write_id ?? '');
  if (!ticketId) {
    return;
  }
  const activity = ticketActivityFromPayload(payload);
  const db = getFirestore();
  const ref = db.collection('supportTickets').doc(ticketId);
  const status = payload.status ?? 'open';
  const shouldProjectMessages = await db.runTransaction(async (transaction) => {
    const existing = (await transaction.get(ref)).data();
    // A delayed open snapshot must not undo a recorded closure.
    if (existing?.status === 'closed' && status !== 'closed') {
      return false;
    }
    const lastMessagePreview =
      activity.lastMessagePreview ??
      (existing?.lastMessagePreview as string | undefined) ??
      null;
    if (leanWriteIdChanged(existing, writeId)) {
      transaction.set(ref, {
        userId: payload.user_id ?? '',
        userEmail: payload.user_email ?? '',
        category: payload.category ?? '',
        status,
        title: payload.title ?? '',
        url: payload.url ?? null,
        createdAt: payload.created_at ?? null,
        closedAt: payload.closed_at ?? null,
        closedBy: payload.closed_by ?? null,
        updatedAt: activity.updatedAt,
        lastMessagePreview,
        attachments: Array.isArray(payload.attachments)
          ? payload.attachments
          : [],
        write_id: writeId,
      });
    } else {
      transaction.set(
        ref,
        {
          updatedAt: activity.updatedAt,
          ...(lastMessagePreview ? { lastMessagePreview } : {}),
        },
        { merge: true },
      );
    }
    return true;
  });
  if (!shouldProjectMessages) {
    return;
  }
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  for (const raw of messages) {
    const message = asObject(raw);
    const messageId = String(message.id ?? '');
    if (!messageId) {
      continue;
    }
    await ref
      .collection('messages')
      .doc(messageId)
      .set({
        authorType: message.author_type ?? '',
        authorId: message.author_id ?? null,
        body: message.body ?? '',
        createdAt: message.created_at ?? null,
        write_id: message.write_id ?? writeId,
      });
  }
}

export const supportLeanProject = onMessagePublished(
  {
    topic: SUPPORT_EVENTS_TOPIC,
    region: 'asia-east1',
  },
  async (event) => {
    const payload = (event.data.message.json ?? {}) as JsonMap;
    const eventType = String(payload.event_type ?? '');
    if (eventType === 'ask.completed') {
      await projectAskCompleted(payload);
    }
  },
);

export const supportTicketLeanProject = onMessagePublished(
  {
    topic: SUPPORT_EVENTS_TOPIC,
    region: 'asia-east1',
  },
  async (event) => {
    const payload = (event.data.message.json ?? {}) as JsonMap;
    const eventType = String(payload.event_type ?? '');
    if (eventType === 'ticket.updated') {
      await projectTicketUpdated(payload);
    }
  },
);

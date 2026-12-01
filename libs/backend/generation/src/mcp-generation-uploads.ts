import { createHash, randomBytes } from 'node:crypto';
import { getFirestore, type Transaction } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions/v2';
import { HttpsError } from 'firebase-functions/v2/https';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { validateContextCharacterCount } from '@study-forge/backend-llm/gemini/prompt-builder/withContextFiles';
import type { ExternalAuthResult } from '@study-forge/backend-core/lib/api-key-auth';

export const uploadPurposes = [
  'screenshot',
  'prompt-attachment',
  'slide-image',
] as const;
type UploadPurpose = (typeof uploadPurposes)[number];

const uploadTtlMs = 30 * 60 * 1000;
const claimedTtlMs = 24 * 60 * 60 * 1000;
const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const textTypes = ['text/plain', 'text/markdown'];
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const uploads = () => getFirestore().collection('mcpGenerationUploads');
const uploadFile = (id: string) =>
  getStorage().bucket().file(`mcp-generation-uploads/${id}`);

interface IUploadMetadata {
  purpose: UploadPurpose;
  filename: string;
  contentType: string;
  size: number;
}

function validateBytes(
  purpose: UploadPurpose,
  mime: string,
  body: Buffer,
): number | undefined {
  let valid = false;
  if (purpose === 'prompt-attachment') {
    try {
      const text = utf8.decode(body);
      if (text.trim() && !text.includes('\0')) return text.length;
    } catch {
      // An invalid UTF-8 attachment has the same error as any invalid file type.
    }
  } else {
    switch (mime) {
      case 'image/png':
        valid = body
          .subarray(0, 8)
          .equals(Buffer.from('89504e470d0a1a0a', 'hex'));
        break;
      case 'image/jpeg':
        valid = body.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
        break;
      case 'image/gif':
        valid = ['GIF87a', 'GIF89a'].includes(body.toString('ascii', 0, 6));
        break;
      case 'image/webp':
        valid =
          body.toString('ascii', 0, 4) === 'RIFF' &&
          body.toString('ascii', 8, 12) === 'WEBP';
        break;
    }
  }
  if (!valid)
    throw new HttpsError(
      'invalid-argument',
      'The upload does not match its declared file type.',
    );
}

export async function prepareGenerationUpload(
  auth: ExternalAuthResult,
  input: IUploadMetadata,
) {
  const maxBytes =
    input.purpose === 'screenshot' ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
  const allowed =
    input.purpose === 'prompt-attachment'
      ? textTypes
      : input.purpose === 'screenshot'
        ? imageTypes.filter((type) => type !== 'image/gif')
        : imageTypes;
  if (
    !allowed.includes(input.contentType) ||
    input.size < 1 ||
    input.size > maxBytes
  ) {
    throw new HttpsError(
      'invalid-argument',
      'Unsupported file type or size for this upload purpose.',
    );
  }
  const collection = uploads();
  const ref = collection.doc();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + uploadTtlMs;
  await collection.firestore.runTransaction(async (transaction) => {
    const outstanding = await transaction.get(
      collection.where('userId', '==', auth.userId).limit(64),
    );
    if (outstanding.size === 64)
      throw new HttpsError(
        'resource-exhausted',
        'Too many outstanding generation uploads.',
      );
    transaction.create(ref, {
      ...input,
      userId: auth.userId,
      apiKeyId: auth.limiterKey,
      tokenHash: tokenHash(token),
      expiresAt,
      status: 'awaiting',
    });
  });
  const projectId =
    process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT;
  const mcpUrl =
    process.env.FUNCTIONS_EMULATOR === 'true'
      ? `http://127.0.0.1:5001/${projectId}/asia-east1/mcp`
      : `https://asia-east1-${projectId}.cloudfunctions.net/mcp`;
  return {
    uploadId: ref.id,
    method: 'PUT',
    uploadUrl: `${mcpUrl}/uploads/${ref.id}`,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': input.contentType,
    },
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export async function receiveGenerationUpload(
  id: string,
  authorization: string | undefined,
  mime: string | undefined,
  body: Buffer,
) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '')?.[1];
  const ref = uploads().doc(id);
  const snapshot = await ref.get();
  const data = snapshot.data();
  if (
    !token ||
    !data ||
    data.tokenHash !== tokenHash(token) ||
    data.expiresAt <= Date.now()
  ) {
    throw new HttpsError(
      'permission-denied',
      'The upload credential is invalid or expired.',
    );
  }
  const key = await FirestorePaths.user(data.userId)
    .collection('apiKeys')
    .doc(data.apiKeyId)
    .get();
  if (key.get('active') !== true)
    throw new HttpsError('permission-denied', 'The API key is revoked.');
  if (data.status !== 'awaiting')
    throw new HttpsError(
      'already-exists',
      'This file has already been uploaded.',
    );
  if (mime !== data.contentType || body.length !== data.size) {
    throw new HttpsError(
      'invalid-argument',
      'The file size or Content-Type differs from the prepared upload.',
    );
  }
  const characterCount = validateBytes(data.purpose, mime, body);
  const file = uploadFile(id);
  const digest = createHash('sha256').update(body).digest('hex');
  try {
    await file.save(body, {
      metadata: { contentType: mime, metadata: { digest } },
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  } catch (error) {
    if (
      !(
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 412
      )
    ) {
      throw error;
    }
    const [metadata] = await file.getMetadata();
    if (metadata.metadata?.digest !== digest) {
      throw new HttpsError(
        'already-exists',
        'This upload ID already has different file bytes.',
      );
    }
  }

  const published = await ref.firestore.runTransaction(async (transaction) => {
    const current = await transaction.get(ref);
    const status: unknown = current.get('status');
    if (
      !current.exists ||
      status === 'deleting' ||
      (status === 'awaiting' && current.get('expiresAt') <= Date.now())
    ) {
      return false;
    }
    if (status === 'awaiting') {
      transaction.update(ref, {
        status: 'ready',
        ...(characterCount === undefined ? {} : { characterCount }),
      });
    }
    return true;
  });
  if (!published) {
    await file.delete({ ignoreNotFound: true });
    throw new HttpsError('failed-precondition', 'This upload is expired.');
  }
}

export async function prepareUploadClaims(
  transaction: Transaction,
  auth: ExternalAuthResult,
  ids: string[],
  purpose: UploadPurpose,
  jobId: string,
  options?: { enforceContextLimit?: boolean },
): Promise<() => void> {
  const refs = ids.map((id) => uploads().doc(id));
  const snapshots = await transaction.getAll(...refs);
  let totalCharacters = 0;
  for (const snapshot of snapshots) {
    const data = snapshot.data();
    if (
      !data ||
      data.userId !== auth.userId ||
      data.apiKeyId !== auth.limiterKey ||
      data.purpose !== purpose ||
      data.status !== 'ready' ||
      data.expiresAt <= Date.now()
    ) {
      throw new HttpsError(
        'failed-precondition',
        'An upload is missing, expired, already used, or for a different purpose.',
      );
    }
    if (options?.enforceContextLimit) {
      const count: unknown = data.characterCount;
      if (
        typeof count !== 'number' ||
        !Number.isSafeInteger(count) ||
        count < 1
      ) {
        throw new HttpsError(
          'failed-precondition',
          'Prepare and upload this attachment again.',
        );
      }
      totalCharacters += count;
    }
  }
  if (options?.enforceContextLimit) {
    try {
      validateContextCharacterCount(totalCharacters);
    } catch (error) {
      if (error instanceof Error)
        throw new HttpsError('invalid-argument', error.message);
      throw error;
    }
  }
  return () => {
    for (const ref of refs) {
      transaction.update(ref, {
        status: 'claimed',
        jobId,
        expiresAt: Date.now() + claimedTtlMs,
      });
    }
  };
}

export async function readGenerationUpload(
  userId: string,
  jobId: string,
  uploadId: string,
) {
  const data = (await uploads().doc(uploadId).get()).data();
  if (
    !data ||
    data.userId !== userId ||
    data.jobId !== jobId ||
    data.status !== 'claimed' ||
    typeof data.contentType !== 'string' ||
    typeof data.filename !== 'string'
  ) {
    throw new Error('Generation upload is unavailable.');
  }
  const [buffer] = await uploadFile(uploadId).download();
  return { buffer, contentType: data.contentType, filename: data.filename };
}

async function deleteUploads(
  snapshot: FirebaseFirestore.QuerySnapshot,
  expiredBefore?: number,
): Promise<void> {
  const results = await Promise.allSettled(
    snapshot.docs.map(async (doc) => {
      if (expiredBefore !== undefined) {
        const expired = await doc.ref.firestore.runTransaction(
          async (transaction) => {
            const current = await transaction.get(doc.ref);
            if (!current.exists || current.get('expiresAt') > expiredBefore)
              return false;
            transaction.update(doc.ref, { status: 'deleting' });
            return true;
          },
        );
        if (!expired) return;
      }
      await uploadFile(doc.id).delete({ ignoreNotFound: true });
      await doc.ref.delete();
    }),
  );
  if (results.some((result) => result.status === 'rejected')) {
    logger.warn('Could not clean up some generation uploads');
  }
}

export async function cleanGenerationUploads(jobId: string): Promise<void> {
  await deleteUploads(await uploads().where('jobId', '==', jobId).get());
}

export async function sweepExpiredGenerationUploads(): Promise<void> {
  const now = Date.now();
  const snapshot = await uploads()
    .where('expiresAt', '<=', now)
    .limit(200)
    .get();
  await deleteUploads(snapshot, now);
}

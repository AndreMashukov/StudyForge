/**
 * Reprice December 2026 Gemini Flash-Lite narration calls with stored usage.
 * Updates per-call estimates and monthly provider-cost rollups together.
 * @release-phase post-functions
 */
import { initializeApp } from 'firebase-admin/app';
import {
  FieldValue,
  getFirestore,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import {
  calculateProviderCostUsd,
  GEMINI_3_8_FLASH_LITE_TTS_MODEL,
  lookupFallbackRate,
  type IProviderRateSnapshot,
} from '../../libs/shared-types/src/index';

const PERIOD_KEY = '2026-12';
const PROVIDER = 'gemini';
const GENERATION_KIND = 'documentNarration';
const CHUNK_SIZE = 100;

interface IRepair {
  ref: DocumentReference;
  rateSnapshot: IProviderRateSnapshot;
  costUsd: number;
}

function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isUnknownNarration(event: DocumentSnapshot): boolean {
  return (
    event.get('costKnown') === false &&
    event.get('periodKey') === PERIOD_KEY &&
    event.get('providerKind') === PROVIDER &&
    event.get('model') === GEMINI_3_8_FLASH_LITE_TTS_MODEL &&
    event.get('modality') === 'speech' &&
    event.get('generationKind') === GENERATION_KIND
  );
}

function planRepair(event: DocumentSnapshot): IRepair | null {
  if (!isUnknownNarration(event) || event.get('status') !== 'ok') {
    return null;
  }

  const inputTokens: unknown = event.get('usage.inputTokens');
  const outputTokens: unknown = event.get('usage.outputTokens');
  const createdAt: unknown = event.get('createdAt');
  if (
    !isTokenCount(inputTokens) ||
    !isTokenCount(outputTokens) ||
    typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt))
  ) {
    return null;
  }

  const rate = lookupFallbackRate(
    PROVIDER,
    GEMINI_3_8_FLASH_LITE_TTS_MODEL,
    'token',
    createdAt,
  );
  if (rate?.inputUsdPer1M === undefined || rate.outputUsdPer1M === undefined) {
    return null;
  }

  const rateSnapshot: IProviderRateSnapshot = {
    meter: rate.meter,
    inputUsdPer1M: rate.inputUsdPer1M,
    outputUsdPer1M: rate.outputUsdPer1M,
    rateCatalogDocId: rate.id,
    source: 'fallback_catalog',
  };
  const costUsd = calculateProviderCostUsd({
    units: { inputTokens, outputTokens },
    rate: rateSnapshot,
  });
  return costUsd === null ? null : { ref: event.ref, rateSnapshot, costUsd };
}

function sumCost(repairs: IRepair[]): number {
  return repairs.reduce((total, repair) => total + repair.costUsd, 0);
}

async function applyRepairs(
  db: Firestore,
  rollupRef: DocumentReference,
  candidates: IRepair[],
): Promise<IRepair[]> {
  return db.runTransaction(async (transaction) => {
    const [rollup, ...events] = await transaction.getAll(
      rollupRef,
      ...candidates.map(({ ref }) => ref),
    );
    const repairs = events.flatMap((event) => planRepair(event) ?? []);
    if (repairs.length === 0) {
      return repairs;
    }

    const unknownCount: unknown = rollup.get('unknownCostEventCount');
    if (!isTokenCount(unknownCount) || unknownCount < repairs.length) {
      throw new Error('Narration repair exceeds the monthly unknown-cost count');
    }

    for (const { ref, rateSnapshot, costUsd } of repairs) {
      transaction.update(ref, {
        costKnown: true,
        costSource: 'provider_usage_estimate',
        costUsd,
        rateSnapshot,
      });
    }

    const costUsd = sumCost(repairs);
    const bucket = {
      knownCostUsd: FieldValue.increment(costUsd),
      eventCount: FieldValue.increment(repairs.length),
    };
    transaction.set(
      rollupRef,
      {
        knownCostUsd: FieldValue.increment(costUsd),
        unknownCostEventCount: FieldValue.increment(-repairs.length),
        byProvider: { [PROVIDER]: bucket },
        byModel: { [GEMINI_3_8_FLASH_LITE_TTS_MODEL]: bucket },
        byGenerationKind: { [GENERATION_KIND]: bucket },
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );

    return repairs;
  });
}

async function planRollup(rollup: QueryDocumentSnapshot) {
  const userRef = rollup.ref.parent.parent;
  if (userRef?.parent.path !== 'users' || rollup.id !== PERIOD_KEY) {
    return { repairs: [], remaining: 0 };
  }

  const events = await userRef
    .collection('llmUsageEvents')
    .where('periodKey', '==', PERIOD_KEY)
    .get();
  const unknown = events.docs.filter((event) => event.get('costKnown') === false);
  const narration = unknown.filter(isUnknownNarration);
  const repairs = narration.flatMap((event) => planRepair(event) ?? []);

  if (
    repairs.length > 0 &&
    (events.size !== rollup.get('totalEventCount') ||
      unknown.length !== rollup.get('unknownCostEventCount'))
  ) {
    throw new Error('December provider-cost rollup does not match its ledger. Retry with a fresh snapshot.');
  }

  return { repairs, remaining: narration.length - repairs.length };
}

async function main(): Promise<void> {
  const projectId = process.env.GCLOUD_PROJECT;
  if (!projectId) {
    throw new Error('Set GCLOUD_PROJECT to the Firestore project to backfill');
  }
  const write = process.argv.includes('--write');
  const db = getFirestore(initializeApp({ projectId }));
  const rollups = await db
    .collectionGroup('providerCostPeriods')
    .where('periodKey', '==', PERIOD_KEY)
    .get();

  const plans = await Promise.all(
    rollups.docs.map(async (rollup) => ({
      ref: rollup.ref,
      ...await planRollup(rollup),
    })),
  );

  const repaired: IRepair[] = [];
  for (const { ref, repairs } of plans) {
    for (let index = 0; index < repairs.length; index += CHUNK_SIZE) {
      const chunk = repairs.slice(index, index + CHUNK_SIZE);
      repaired.push(...(write ? await applyRepairs(db, ref, chunk) : chunk));
    }
  }

  const remaining = plans.reduce((total, plan) => total + plan.remaining, 0);
  console.log(
    `${projectId} ${PERIOD_KEY} ${write ? 'applied' : 'dry-run'}: ` +
      `${repaired.length} narration events, $${sumCost(repaired).toFixed(6)} estimated cost, ` +
      `${remaining} narration events without recoverable usage`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

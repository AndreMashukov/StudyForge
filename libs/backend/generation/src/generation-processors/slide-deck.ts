import { logger } from 'firebase-functions/v2';
import * as admin from 'firebase-admin';
import { createHash, randomUUID } from 'crypto';
import type { GenerateSlideDeckRequest, Slide } from '@shared-types';
import { RuleApplicability } from '@shared-types';
import { DocumentCrudService } from '@study-forge/backend-documents/document-crud';
import { completePendingSlideDeck } from '@study-forge/backend-artifacts/artifact-generation-records';
import { trackMcpSlideImageReservation } from '../mcp-slide-image-settlement';
import { readGenerationUpload } from '../mcp-generation-uploads';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { GenerationJob } from '../generation-jobs';
import { GenerationJobPayloadStorage } from '../generation-job-payload-storage';
import {
  LlmGenerationService,
  resolveSlideDeckGenerationAudit,
  resolveTextGenerationAudit,
} from '@study-forge/backend-llm/llm';
import { SlideDeckPromptBuilder } from '@study-forge/backend-llm/llm/prompt-builder';
import { isRuleResolutionMode, resolveEffectiveRules } from '@study-forge/backend-directories/rule-resolution';
import {
  adjustUserStorageUsage,
  releaseUserStorageReservation,
  reserveUserStorageBytes,
  reserveUsageCredits,
  settleUserStorageReservation,
} from '@study-forge/backend-core/services/usage-limits-service';

const redactId = (id: string): string =>
  createHash('sha256').update(id).digest('hex').slice(0, 8);

export class SlideDeckGenerationProcessor {
  static async process(job: GenerationJob): Promise<void> {
    const deckSnap = await admin
      .firestore()
      .collection('users')
      .doc(job.userId)
      .collection('slideDecks')
      .doc(job.recordId)
      .get();

    if (!deckSnap.exists) {
      throw new Error(`Pending slide deck ${job.recordId} not found`);
    }

    const deckData = deckSnap.data() as { generationStatus?: string };
    if (deckData.generationStatus === 'completed') {
      logger.info('Skipping terminal slide deck generation record', {
        userId: job.userId,
        jobId: job.id,
        slideDeckId: job.recordId,
      });
      return;
    }

    if (deckData.generationStatus === 'failed') {
      throw new Error(`Pending slide deck ${job.recordId} is already failed`);
    }

    const requestData = await GenerationJobPayloadStorage.readJson<
      GenerateSlideDeckRequest & { imageUploadIds?: string[] }
    >(job.payloadStoragePath);

    const documentIds = requestData.documentIds;
    const uploadedPaths: string[] = [];
    const uploadedBytesByPath = new Map<string, number>();
    const u = redactId(job.userId);

    try {
      const documentDataList = await Promise.all(
        documentIds.map(async (docId) => {
          const doc = await DocumentCrudService.getDocumentWithContent(job.userId, docId);
          if (!doc?.content) {
            throw new Error(`Document ${docId} does not exist or has no content`);
          }
          return doc;
        })
      );

      const combinedContent = documentDataList.map((d) => d.content).join('\n\n---\n\n');

      let injectedRules: string | undefined;
      let appliedRuleIdsForSave: string[] = [];
      const explicitRuleIds = requestData.ruleIds?.length
        ? requestData.ruleIds
        : requestData.additionalRuleIds;
      const mode = requestData.ruleResolutionMode
        ?? (requestData.ruleIds?.length ? 'explicit-only' : 'inherit-plus-explicit');
      const { text: rulesText, ruleIds: resolvedAppliedIds } = await resolveEffectiveRules({
        userId: job.userId,
        directoryId: job.directoryId,
        operation: RuleApplicability.SLIDE_DECK,
        additionalRuleIds: explicitRuleIds,
        mode: isRuleResolutionMode(mode) ? mode : 'inherit-plus-explicit',
      });
      appliedRuleIdsForSave = resolvedAppliedIds;
      const base = requestData.additionalPrompt?.trim() || '';
      if (rulesText && base) {
        injectedRules = `${rulesText}\n\n${base}`;
      } else if (rulesText) {
        injectedRules = rulesText;
      } else if (base) {
        injectedRules = base;
      }

      const slideOutline = await LlmGenerationService.generateSlideDeckOutline(
        job.userId,
        combinedContent,
        requestData.additionalPrompt || undefined,
        injectedRules
      );

      const imageUploadIds = requestData.imageUploadIds;
      if (imageUploadIds && slideOutline.length !== imageUploadIds.length) {
        throw new Error(
          `Generated ${slideOutline.length} slides, but received ${imageUploadIds.length} images. Submit one image per slide.`,
        );
      }

      if (
        job.externalSubmission &&
        !imageUploadIds &&
        slideOutline.length > 0
      ) {
        await reserveGeneratedSlideImages(job, slideOutline.length);
      }

      const CONCURRENCY = 3;
      const slides: Slide[] = slideOutline.map((outline) => ({
        id: admin.firestore().collection('tmp').doc().id,
        title: outline.title,
        content: outline.content,
        speakerNotes: outline.speakerNotes,
      }));

      for (let batch = 0; batch < slides.length; batch += CONCURRENCY) {
        const chunk = slides.slice(batch, batch + CONCURRENCY);

        const results = await Promise.allSettled(
          chunk.map(async (slide, ci) => {
            const i = batch + ci;
            const image = imageUploadIds
              ? await readGenerationUpload(
                  job.userId,
                  job.id,
                  imageUploadIds[i],
                )
              : await generateSlideImage(job.userId, slide, injectedRules);
            if (image) {
              const { buffer: imageBuffer, contentType } = image;
              const reservedBytes = imageBuffer.length;
              await reserveUserStorageBytes(job.userId, reservedBytes);

              const extension = contentType.split('/')[1];
              const storagePath = `users/${job.userId}/slideDecks/${slide.id}/slide-${i}.${extension}`;
              const downloadToken = randomUUID();
              const file = admin.storage().bucket().file(storagePath);
              try {
                await file.save(imageBuffer, {
                  metadata: {
                    contentType,
                    metadata: { firebaseStorageDownloadTokens: downloadToken },
                  },
                  resumable: false,
                });
                uploadedPaths.push(storagePath);
                const [fileMetadata] = await file.getMetadata();
                const storedBytes = parseInt(
                  String(fileMetadata.size || imageBuffer.length),
                  10,
                );
                await settleUserStorageReservation({
                  userId: job.userId,
                  reservedBytes,
                  actualBytes: storedBytes,
                });
                slide.imageStoragePath = storagePath;
                slide.imageDownloadToken = downloadToken;
                uploadedBytesByPath.set(storagePath, storedBytes);
              } catch (error) {
                await releaseUserStorageReservation({
                  userId: job.userId,
                  reservedBytes,
                }).catch(() => undefined);
                throw error;
              }
            }
          }),
        );
        const failure = results.find((result) => result.status === 'rejected');
        if (failure) throw failure.reason;
      }

      const finalTitle = requestData.title?.trim()
        || (documentIds.length === 1
          ? `Slides for "${documentDataList[0].title}"`
          : `Slides for "${documentDataList[0].title}" + ${documentIds.length - 1} more`);

      const { generationModel, generationModelUsage } = imageUploadIds
        ? await resolveTextGenerationAudit(job.userId, 'slideDeckText')
        : await resolveSlideDeckGenerationAudit(job.userId);

      await completePendingSlideDeck(job.userId, job.recordId, {
        title: finalTitle,
        slides,
        appliedRuleIds: appliedRuleIdsForSave,
        generationModel,
        generationModelUsage,
      });

      logger.info('Slide deck generation completed', {
        userIdHash: u,
        slideDeckId: job.recordId,
        jobId: job.id,
      });

      await GenerationJobPayloadStorage.delete(job.payloadStoragePath).catch(() => {/* best-effort */});
    } catch (error) {
      if (uploadedPaths.length > 0) {
        const bucket = admin.storage().bucket();
        await Promise.allSettled(
          uploadedPaths.map(async (path) => {
            try {
              await bucket.file(path).delete();
            } catch {
              return;
            }
            const storedBytes = uploadedBytesByPath.get(path);
            if (storedBytes && storedBytes > 0) {
              await adjustUserStorageUsage({
                userId: job.userId,
                deltaBytes: -storedBytes,
              }).catch(() => undefined);
            }
          }),
        );
      }
      throw error;
    }
  }
}

async function generateSlideImage(
  userId: string,
  slide: Slide,
  rules: string | undefined,
) {
  // The deck-level throttle gates this job, including batched image generation.
  const brief = await LlmGenerationService.generateSlideImageBrief(
    userId,
    slide.title,
    slide.content,
    rules,
  );
  let imageBase64 = brief
    ? await LlmGenerationService.generateSlideImageFromPrompt(
        userId,
        SlideDeckPromptBuilder.buildSlideImageFromBriefPrompt(brief),
      )
    : null;
  if (!imageBase64) {
    imageBase64 = await LlmGenerationService.generateSlideImage(
      userId,
      slide.title,
      slide.content,
      rules,
    );
  }
  return imageBase64
    ? { buffer: Buffer.from(imageBase64, 'base64'), contentType: 'image/png' }
    : null;
}

async function reserveGeneratedSlideImages(
  job: GenerationJob,
  slideCount: number,
): Promise<void> {
  const jobRef = FirestorePaths.generationJob(job.userId, job.id);
  const current = await jobRef.get();
  if (current.get('slideImageUsageReservationId')) {
    if (current.get('reservedSlideImageCount') !== slideCount) {
      throw new Error(
        'The retried slide outline has a different number of slides. Submit a new generation request.',
      );
    }
    return;
  }

  await reserveUsageCredits({
    userId: job.userId,
    generationKind: 'slideDeckImage',
    quantity: slideCount,
    onReserve: async (transaction, reservationId) => {
      const snapshot = await transaction.get(jobRef);
      if (
        snapshot.get('status') !== 'processing' ||
        snapshot.get('slideImageUsageReservationId')
      ) {
        throw new Error(
          'The generation job can no longer reserve credits for slide images.',
        );
      }
      transaction.update(jobRef, {
        slideImageUsageReservationId: reservationId,
        reservedSlideImageCount: slideCount,
      });
      trackMcpSlideImageReservation(transaction, job, reservationId);
    },
  });
}

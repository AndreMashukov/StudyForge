import { logger } from 'firebase-functions/v2';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { sweepStaleGenerations } from '@study-forge/backend-generation/stale-generation-sweeper';
import { sweepExpiredGenerationUploads } from '@study-forge/backend-generation/mcp-generation-uploads';
import { retryMcpSlideImageSettlements } from '@study-forge/backend-generation/mcp-slide-image-settlement';

export const sweepStaleGenerationsSchedule = onSchedule(
  {
    region: 'asia-east1',
    schedule: 'every 15 minutes',
    timeZone: 'UTC',
  },
  async () => {
    const results = await Promise.allSettled([
      sweepStaleGenerations(),
      sweepExpiredGenerationUploads(),
      retryMcpSlideImageSettlements(),
    ]);
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    );
    if (failures.length > 0) {
      logger.error('Generation sweeps failed', {
        errors: failures.map((error) =>
          error instanceof Error ? error.message : String(error),
        ),
      });
      throw new AggregateError(
        failures,
        'One or more generation sweeps failed',
      );
    }
  },
);

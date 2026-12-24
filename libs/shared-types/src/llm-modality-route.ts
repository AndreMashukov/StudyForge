import { z } from 'zod';

export const llmModalityRouteSchema = z.object({
  connectionId: z.string().trim().min(1, 'Provider connection is required'),
  model: z.string().trim().min(1, 'Model is required'),
});

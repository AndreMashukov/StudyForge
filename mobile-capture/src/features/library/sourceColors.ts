import {
  getDocumentFallbackColor,
  type AgentReferencedItemType,
  type DirectoryItemSummary,
} from '@shared-types';
import { z } from 'zod';

export const sourceColorSchema = z
  .string()
  .trim()
  .regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  .optional()
  .catch(undefined);

export const sourceColorListSchema = z
  .array(sourceColorSchema)
  .optional()
  .catch(undefined)
  .transform((colors) =>
    colors?.filter((color): color is string => color !== undefined),
  );

export const artifactSourceColorsSchema = z.object({
  documentColor: sourceColorSchema,
  documentColors: sourceColorListSchema,
});

type IArtifactSourceColors = Pick<
  DirectoryItemSummary,
  'documentColor' | 'documentColors'
>;

const DEFAULT_ARTIFACT_COLOR = '#8b5cf6';

export function getDocumentSourceColor(id: string, color?: string): string {
  return color ?? getDocumentFallbackColor(id);
}

export function getArtifactSourceColors(
  { documentColor, documentColors }: IArtifactSourceColors,
  fallback = DEFAULT_ARTIFACT_COLOR,
): string[] {
  if (documentColors?.length) return documentColors;
  return [documentColor ?? fallback];
}

export function getRecentItemSourceColors(
  itemType: AgentReferencedItemType,
  id: string,
  accentColors?: string[],
): string[] | undefined {
  if (itemType === 'directory') return undefined;
  if (accentColors?.length) return accentColors;
  return itemType === 'document'
    ? [getDocumentSourceColor(id)]
    : getArtifactSourceColors({});
}

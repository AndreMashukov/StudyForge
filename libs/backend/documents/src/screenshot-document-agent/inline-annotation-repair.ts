import { z } from 'zod';
import type { IInlineAnnotationRepairTarget } from '../document-html/inline-annotation-validator';

const annotationText = z.string().trim().min(1).max(300).regex(/^[^[\]<>\r\n]+$/);
const annotationResponseSchema = z.object({
  annotations: z.array(z.object({
    index: z.number().int().nonnegative(),
    pinyin: annotationText.regex(/^[\p{Script=Latin}\p{M} '’-]+$/u),
    english: annotationText,
  })),
});

export function buildInlineAnnotationRepairPrompt(targets: IInlineAnnotationRepairTarget[]): string {
  const entries = targets.map(({ index, token, context }) => ({ index, token, context }));
  return `Supply only the missing Mandarin inline annotations for these exact Chinese words or phrases.

For each entry, use the given context to determine the correct Mandarin Pinyin with diacritic tone marks (neutral tones are allowed) and concise English meaning. Keep pronunciation and gloss separate. Preserve every original character; do not rewrite the surrounding sentence. Some contexts already include correct inline annotations for other words.

${JSON.stringify(entries, null, 2)}

Return ONLY one JSON object with exactly one annotation per supplied index:
{"annotations":[{"index":0,"pinyin":"zhōng","english":"inside"}]}
Use the supplied indexes. Do not include brackets or HTML inside pinyin or English values.`;
}

export function applyInlineAnnotationRepair(
  draft: string,
  targets: IInlineAnnotationRepairTarget[],
  response: string,
): string {
  const jsonMatch = response.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Inline annotation repair did not return JSON');

  const { annotations } = annotationResponseSchema.parse(JSON.parse(jsonMatch[0]));
  const byIndex = new Map(annotations.map((annotation) => [annotation.index, annotation]));
  if (annotations.length !== targets.length || byIndex.size !== targets.length) {
    throw new Error('Inline annotation repair must return exactly one annotation for every target');
  }

  let repaired = draft;
  for (const target of [...targets].sort((left, right) => right.insertAt - left.insertAt)) {
    const annotation = byIndex.get(target.index);
    if (!annotation) throw new Error(`Inline annotation repair omitted target ${target.index}`);
    const text = `${annotation.pinyin} - ${annotation.english}`.replace(/&/g, '&amp;');
    repaired = `${repaired.slice(0, target.insertAt)} [${text}]${repaired.slice(target.insertAt)}`;
  }
  return repaired;
}

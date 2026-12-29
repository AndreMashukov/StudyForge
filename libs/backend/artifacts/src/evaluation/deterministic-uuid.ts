import { createHash } from 'node:crypto';

/** The same text always gives the same UUID, so that a retry cannot create a second record. */
export function deterministicUuid(text: string): string {
  const hash = createHash('sha256').update(JSON.stringify(text)).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

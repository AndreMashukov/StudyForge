/**
 * New threads not yet confirmed by a client read. HTTP acknowledgement can
 * precede the first Firestore query finishing, so a cached not-found response
 * must not discard the selection or its draft in that window.
 */
const startingThreadIds = new Set<string>();

export function markThreadStarting(threadId: string): void {
  startingThreadIds.add(threadId);
}

export function clearThreadStarting(threadId: string): void {
  startingThreadIds.delete(threadId);
}

export function isThreadStarting(threadId: string): boolean {
  return startingThreadIds.has(threadId);
}

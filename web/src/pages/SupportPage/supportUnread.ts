import type { SupportMessage } from './supportFirestore';

/**
 * Which support messages a user has seen (ADR 023). Stored in
 * `supportReads/{uid}`: ISO times per ticket and per help question, plus a
 * baseline so replies from before this existed do not all show as new.
 */
export interface SupportReads {
  baselineAt: string | null;
  tickets: Record<string, string>;
  asks: Record<string, string>;
}

export type SupportReadKind = 'tickets' | 'asks';

export const EMPTY_SUPPORT_READS: SupportReads = {
  baselineAt: null,
  tickets: {},
  asks: {},
};

/** Milliseconds for an ISO-like time, or null when it cannot be read. */
export function supportTimeMs(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Staff and system messages are replies; the user's own never count. */
export function isSupportReply(message: SupportMessage): boolean {
  return message.authorType !== 'user';
}

/** The time a user last saw an item: its own mark, else the baseline. */
export function lastSeenMs(
  reads: SupportReads,
  kind: SupportReadKind,
  id: string,
): number {
  const own = supportTimeMs(reads[kind][id]);
  const baseline = supportTimeMs(reads.baselineAt);
  return Math.max(own ?? 0, baseline ?? 0);
}

/** Replies newer than the last time the item was seen. */
export function countUnreadReplies(
  messages: SupportMessage[],
  seenMs: number,
): number {
  let count = 0;
  for (const message of messages) {
    if (!isSupportReply(message)) {
      continue;
    }
    const at = supportTimeMs(message.createdAt);
    if (at !== null && at > seenMs) {
      count += 1;
    }
  }
  return count;
}

/** The latest message time, as an ISO string, or null with no usable times. */
export function latestMessageIso(messages: SupportMessage[]): string | null {
  let latest: number | null = null;
  for (const message of messages) {
    const at = supportTimeMs(message.createdAt);
    if (at !== null && (latest === null || at > latest)) {
      latest = at;
    }
  }
  return latest === null ? null : new Date(latest).toISOString();
}

/**
 * The time to record so every current message counts as seen, or null when it
 * is already recorded (so opening an item does not write on every snapshot).
 */
export function nextSeenIso(
  reads: SupportReads,
  kind: SupportReadKind,
  id: string,
  messages: SupportMessage[],
): string | null {
  const latest = latestMessageIso(messages);
  if (latest === null) {
    return null;
  }
  const latestMs = Date.parse(latest);
  return latestMs > lastSeenMs(reads, kind, id) ? latest : null;
}

export function sumUnread(counts: Record<string, number>): number {
  let total = 0;
  for (const value of Object.values(counts)) {
    total += value;
  }
  return total;
}

/** Badge text: a count, capped so it fits. Empty when nothing is unread. */
export function formatUnreadBadge(count: number): string {
  if (count <= 0) {
    return '';
  }
  return count > 99 ? '99+' : String(count);
}

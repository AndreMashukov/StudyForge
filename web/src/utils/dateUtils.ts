import { addDays, format, isValid, parse, parseISO } from 'date-fns';

/**
 * Utility functions for date formatting and handling using date-fns
 */

/**
 * Converts various date formats to a valid Date object
 * @param date - Date value that can be Date, Firebase Timestamp, raw Firebase Timestamp, string, number, or null/undefined
 * @returns Valid Date object or null
 */
const parseDate = (
  date:
    | Date
    | { toDate(): Date }
    | { _seconds: number; _nanoseconds: number }
    | string
    | number
    | null
    | undefined,
): Date | null => {
  try {
    // Handle null/undefined
    if (date === null || date === undefined) {
      return null;
    }

    // Handle Date objects
    if (date instanceof Date) {
      return isValid(date) ? date : null;
    }

    // Handle Firebase Timestamp objects (objects with toDate method)
    if (
      typeof date === 'object' &&
      date !== null &&
      'toDate' in date &&
      typeof date.toDate === 'function'
    ) {
      try {
        const convertedDate = date.toDate();
        return isValid(convertedDate) ? convertedDate : null;
      } catch {
        return null;
      }
    }

    // Handle raw Firebase Timestamp objects (with _seconds and _nanoseconds)
    if (
      typeof date === 'object' &&
      date !== null &&
      '_seconds' in date &&
      '_nanoseconds' in date
    ) {
      try {
        // Convert Firebase Timestamp to JavaScript Date
        // _seconds is Unix timestamp in seconds, _nanoseconds is additional precision
        const timestamp = date as { _seconds: number; _nanoseconds: number };
        const milliseconds =
          timestamp._seconds * 1000 +
          Math.floor(timestamp._nanoseconds / 1000000);
        const convertedDate = new Date(milliseconds);
        return isValid(convertedDate) ? convertedDate : null;
      } catch {
        return null;
      }
    }

    // Handle number timestamps (Unix timestamps)
    if (typeof date === 'number') {
      const dateFromNumber = new Date(date);
      return isValid(dateFromNumber) ? dateFromNumber : null;
    }

    // Handle string dates
    if (typeof date === 'string') {
      // Skip empty strings
      if (date.trim() === '') {
        return null;
      }

      // Try parsing as ISO string first
      try {
        const isoDate = parseISO(date);
        if (isValid(isoDate)) {
          return isoDate;
        }
      } catch {
        // Fall through to regular Date parsing
      }

      // Try regular Date parsing
      const parsedDate = new Date(date);
      if (isValid(parsedDate)) {
        return parsedDate;
      }
    }

    return null;
  } catch {
    return null;
  }
};

/**
 * Formats a date value that can come from Firebase Firestore in various formats
 * @param date - Date value that can be Date, Firebase Timestamp, raw Firebase Timestamp, string, number, or null/undefined
 * @returns Formatted date string or fallback value
 */
export const formatDate = (
  date:
    | Date
    | { toDate(): Date }
    | { _seconds: number; _nanoseconds: number }
    | string
    | number
    | null
    | undefined,
): string => {
  const parsedDate = parseDate(date);

  if (!parsedDate) {
    return 'Unknown';
  }

  try {
    return format(parsedDate, 'M/d/yyyy');
  } catch {
    return 'Unknown';
  }
};

/**
 * Formats a date with custom format string using date-fns
 * @param date - Date value that can be Date, Firebase Timestamp, raw Firebase Timestamp, string, number, or null/undefined
 * @param formatString - date-fns format string (default: 'MMM d, yyyy')
 * @returns Formatted date string or fallback value
 */
function formatDurationSeconds(totalSeconds: number): string {
  if (totalSeconds < 60) return `${Math.round(totalSeconds)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

/**
 * Computes generation duration in milliseconds from created/completed timestamps.
 */
export const computeGenerationDurationMs = (
  createdAt:
    | Date
    | { toDate(): Date }
    | { _seconds: number; _nanoseconds: number }
    | string
    | number
    | null
    | undefined,
  completedAt:
    | Date
    | { toDate(): Date }
    | { _seconds: number; _nanoseconds: number }
    | string
    | number
    | null
    | undefined,
): number | null => {
  const start = parseDate(createdAt);
  const end = parseDate(completedAt);
  if (!start || !end) return null;
  const durationMs = end.getTime() - start.getTime();
  return durationMs >= 0 ? durationMs : null;
};

/**
 * Formats generation duration for tooltip display.
 */
export const formatGenerationDuration = (
  createdAt:
    | Date
    | { toDate(): Date }
    | { _seconds: number; _nanoseconds: number }
    | string
    | number
    | null
    | undefined,
  completedAt:
    | Date
    | { toDate(): Date }
    | { _seconds: number; _nanoseconds: number }
    | string
    | number
    | null
    | undefined,
): string => {
  const durationMs = computeGenerationDurationMs(createdAt, completedAt);
  if (durationMs === null) return 'Unavailable';
  return formatDurationSeconds(Math.round(durationMs / 1000));
};

export const formatLocalIsoDate = (date: Date = new Date()): string => {
  return format(date, 'yyyy-MM-dd');
};

export const parseRequiredIsoDateString = (
  value: string | undefined,
  fieldName: string,
): Date => {
  const date = value ? parseISO(value) : new Date();
  if (!isValid(date)) {
    throw new Error(`${fieldName} must be a valid ISO date string`);
  }
  return date;
};

export const formatDateWithOptions = (
  date:
    | Date
    | { toDate(): Date }
    | { _seconds: number; _nanoseconds: number }
    | string
    | number
    | null
    | undefined,
  formatString = 'MMM d, yyyy',
): string => {
  const parsedDate = parseDate(date);

  if (!parsedDate) {
    return 'Invalid date';
  }

  try {
    return format(parsedDate, formatString);
  } catch {
    return 'Invalid date';
  }
};

/** The learner's local calendar day as `YYYY-MM-DD`. The Dashboard groups everything by it (ADR 024). */
export const formatLocalDay = (
  date: Parameters<typeof formatDate>[0] = new Date(),
): string => {
  const parsedDate = parseDate(date);
  return parsedDate ? format(parsedDate, 'yyyy-MM-dd') : 'Invalid date';
};

/** Midnight at the start of a local `YYYY-MM-DD` day. */
export const localDayStart = (day: string): Date =>
  parse(day, 'yyyy-MM-dd', new Date());

/** Midnight at the end of a local `YYYY-MM-DD` day (the start of the next one). */
export const localDayEnd = (day: string): Date =>
  addDays(localDayStart(day), 1);

/** Date groups in workspace-agent History use the learner's local calendar. */
export const agentHistoryDateGroup = (
  value: Parameters<typeof formatDate>[0],
): string => {
  const date = parseDate(value);
  if (!date) return 'Earlier';
  const today = new Date();
  if (formatLocalIsoDate(date) === formatLocalIsoDate(today)) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  return formatLocalIsoDate(date) === formatLocalIsoDate(yesterday)
    ? 'Yesterday'
    : 'Earlier';
};

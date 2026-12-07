import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', () => ({
  documentId: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
}));
vi.mock('./firestorePaths', () => ({ studyDayCollection: vi.fn() }));

import { toStudyDay } from './studyDayQueries';

describe('toStudyDay', () => {
  it('reads the totals and keeps the date from the document id', () => {
    expect(
      toStudyDay('2026-12-10', { totalSeconds: 2580, sessionCount: 2 }),
    ).toEqual({ date: '2026-12-10', totalSeconds: 2580, sessionCount: 2 });
  });
  it('treats missing or invalid numbers as zero', () => {
    expect(
      toStudyDay('2026-12-10', { totalSeconds: 'x', sessionCount: -3 }),
    ).toEqual({ date: '2026-12-10', totalSeconds: 0, sessionCount: 0 });
    expect(toStudyDay('2026-12-10', {})).toMatchObject({ totalSeconds: 0 });
  });
});

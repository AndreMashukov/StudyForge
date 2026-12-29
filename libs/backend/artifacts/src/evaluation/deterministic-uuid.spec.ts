import { expect, it } from 'vitest';
import { deterministicUuid } from './deterministic-uuid';

it('never changes, as LangSmith has records under these IDs', () => {
  expect(deterministicUuid('evaluation/v6.unique_answer')).toBe(
    '261773e7-76cd-5fa7-8902-6b5a4d78426b',
  );
});

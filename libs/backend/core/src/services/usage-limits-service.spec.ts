import { expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {},
  getFirestore: vi.fn(),
}));

import { parseFeaturePolicies } from './usage-limits-service';

it('keeps spoken answers off until a plan has a policy for them', () => {
  const policies = parseFeaturePolicies({});
  expect(policies?.scratchPadTranscription).toEqual({
    enabled: false,
    creditCost: 0,
  });
  // Other kinds stay on, as they always have.
  expect(policies?.quiz.enabled).toBe(true);

  expect(
    parseFeaturePolicies({
      scratchPadTranscription: { enabled: true, creditCost: 0 },
    })?.scratchPadTranscription.enabled,
  ).toBe(true);
});

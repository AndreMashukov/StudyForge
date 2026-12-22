/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RuleApplicability } from '@shared-types';
import { CompactRuleSelector } from './CompactRuleSelector';

const mocks = vi.hoisted(() => ({ query: vi.fn(), setRule: vi.fn() }));

vi.mock('../../store/api/Rules/rulesApi', () => ({
  useGetApplicableRulesQuery: mocks.query,
  useSetRuleAlwaysApplyMutation: () => [mocks.setRule],
}));
vi.mock('../LoadingSkeletons', () => ({ RuleListSkeleton: () => null }));
vi.mock('../VirtualizedList', () => ({ VirtualizedList: () => null }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('CompactRuleSelector initialization', () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([{ defaultRuleIds: ['mandarin-rule'] }, { defaultRuleIds: [] }])('reports the resolved defaults even if the selection is empty: $defaultRuleIds', ({ defaultRuleIds }) => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const onSelectionChange = vi.fn();
    const render = () => root.render(
      <CompactRuleSelector
        directoryId="python"
        operation={RuleApplicability.FLASHCARD}
        selectedRuleIds={[]}
        onSelectionChange={onSelectionChange}
      />,
    );
    try {
      mocks.query.mockReturnValue({ currentData: undefined, isSuccess: false, isFetching: true });
      act(render);
      expect(onSelectionChange).not.toHaveBeenCalled();

      mocks.query.mockReturnValue({
        currentData: { rules: [], defaultRuleIds },
        isSuccess: true,
        isFetching: false,
      });
      act(render);
      expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(defaultRuleIds);
      act(render);
      expect(onSelectionChange).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
    }
  });
});

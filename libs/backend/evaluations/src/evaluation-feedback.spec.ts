import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  finish: vi.fn(),
  publish: vi.fn(),
  judge: vi.fn(),
}));
vi.mock('./evaluation-store', () => ({
  claimEvaluationFeedback: mocks.claim,
  finishEvaluationFeedback: mocks.finish,
}));
vi.mock('./evaluate-diagram-quiz', () => ({
  publishEvaluationFeedback: mocks.publish,
  evaluateDiagramQuiz: mocks.judge,
}));
import { publishStoredEvaluationFeedback } from './evaluation-feedback';

describe('feedback worker', () => {
  it('publishes the original saved result without invoking a judge', async () => {
    const result = { traceId: 'trace', traceProjectId: 'project' };
    const evaluation = { result };
    mocks.claim.mockResolvedValue({ evaluation, result, executionId: 'lease' });
    mocks.publish.mockResolvedValue('published');
    await publishStoredEvaluationFeedback('eval', 'secret', false);
    expect(mocks.publish).toHaveBeenCalledWith(
      'eval',
      evaluation,
      result,
      'secret',
      false,
    );
    expect(mocks.finish).toHaveBeenCalledWith('eval', 'lease', 'published');
    expect(mocks.judge).not.toHaveBeenCalled();
  });
  it('records a failed publication for subsequent reconciliation even if publication throws', async () => {
    mocks.claim.mockResolvedValue({
      evaluation: {},
      result: {},
      executionId: 'lease',
    });
    mocks.publish.mockRejectedValue(new Error('Transient error'));
    await expect(
      publishStoredEvaluationFeedback('eval', 'secret', false),
    ).rejects.toThrow('Transient error');
    expect(mocks.finish).toHaveBeenCalledWith('eval', 'lease', 'failed');
  });
});

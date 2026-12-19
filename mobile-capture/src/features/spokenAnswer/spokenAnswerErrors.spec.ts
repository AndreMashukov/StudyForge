import { expect, it } from 'vitest';
import { SPOKEN_ANSWER_TOO_LONG_CODE } from '@shared-types';
import { describeTranscribeError } from './spokenAnswerErrors';

it.each([
  ['a recording over the limit', SPOKEN_ANSWER_TOO_LONG_CODE, false],
  ['a plan without spoken answers', 'FEATURE_DISABLED', false],
  ['anything else', 'OTHER', true],
])(
  'offers to send %s again only when that can help',
  (_name, code, canRetry) => {
    expect(
      describeTranscribeError({
        code: 'functions/invalid-argument',
        message: 'Refused',
        details: { code },
      }).canRetry,
    ).toBe(canRetry);
  },
);

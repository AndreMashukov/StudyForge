import { AppState } from 'react-native';
import { auth } from '../../lib/firebase';
import { createStudyTimeSession } from './studyTimeSession';
import { telemetryOutbox } from './telemetry';

const SAVE_INTERVAL_MS = 2 * 60_000;

let userId: string | undefined;

/** App-wide study time on mobile (ADR 024). Screens talk to this one session. */
export const studyTime = createStudyTimeSession({
  enqueue: (uid, pieces) =>
    telemetryOutbox.enqueue({
      kind: 'studyTime',
      userId: uid,
      request: { pieces },
    }),
  getUserId: () => userId,
});

let started = false;

/** Save study time every couple of minutes, when the app goes to the background and when the account changes. */
export function startStudyTime(): void {
  if (started) return;
  started = true;
  userId = auth.currentUser?.uid;

  auth.onAuthStateChanged((user) => {
    // Time so far belongs to the account that earned it.
    void studyTime.save().finally(() => {
      userId = user?.uid;
    });
  });

  AppState.addEventListener('change', (state) => {
    if (state === 'active') return;
    // The phone is in a pocket: credit up to the last touch, not the whole stay.
    studyTime.touch();
    studyTime.pause();
    void studyTime.save();
  });

  setInterval(() => {
    if (AppState.currentState === 'active') void studyTime.save();
  }, SAVE_INTERVAL_MS);
}

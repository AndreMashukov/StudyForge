# ADR 024: Study sessions

## Status

Accepted (2026-12-07).

## Context

The Dashboard showed study time as a sum of 30-second slices per material. It rarely matched what the learner felt they had studied, and a review of the tracking found real faults:

- After the first tab switch the tracker stopped and never restarted, so the rest of the visit was lost.
- The save on leaving the page called a function that was never exported, so the last stretch was lost.
- Time was added that was not studied: up to 5 minutes of idle tail after each walk-away, and a 5-minute fallback on every visit.
- Days were UTC days stamped when the data was saved, so in UTC+8 the day began at 8 am.
- Only seven web player pages counted. Chat, Progress review, narration and the whole mobile app did not.

## Decision

1. **A study session groups study intervals.** Intervals separated by up to 10 minutes belong to the same session. Study time is the union of the recorded study intervals.
2. **What counts.** The seven players, the document reader, Progress review, agent and document chat, and narration listening. Library browsing, settings and waiting for generation do not.
3. **Web and mobile** write to the same place. A shared clock (`studyClock`) in `libs/client-data` turns "the learner did something" into time pieces; each platform only reports actions.
4. **Close the interval on departure or backgrounding.** A return starts a fresh interval. A visible document reader can accrue up to 10 minutes after the last interaction, then resumes on input. Narration playing and a visible chat reply streaming keep time running without input (`hold` and `release`), with a safety limit. Narration can continue in the background while audio plays.
5. **Overlap between devices counts once.** A day's time is the union of its time ranges. Directory Share still credits each material, so it can exceed study time.
6. **Days are the learner's local days**, for study time and for the rest of the Dashboard (filter, heatmap, artifact counts). Pieces are split at local midnight.
7. **Storage.** `users/{uid}/studyDays/{localDate}` holds `intervals` (a flat `[start, end, …]` list, because Firestore has no nested arrays), the ids of pieces already counted, `totalSeconds` and `sessionCount`. The folder totals in `interactionStats` keep being incremented, once per new piece id, for Directory Share and folder moves. One transaction per day.
8. **Nothing is lost on close or offline.** Pieces are queued before they are sent: in localStorage on web, in the telemetry outbox on mobile. Piece ids make retries safe.
9. **Old data stays.** Days before the switch show the recorded minutes with no session count, with a note giving the switch date. A day with a study-session record uses it and ignores the older estimate for that day.
10. **Display.** A Study time card (minutes and sessions, compared with the previous period), heatmap tooltips with minutes and sessions, and minutes beside each Directory Share percentage. The web Dashboard shows pending study time while a local write is queued and refreshes those figures after the write succeeds.

## Considered Options

- **Active time only** (count seconds of input, cap each gap at a few seconds). Closest to attention, but it undercounts reading and listening, which is where the feeling of lost time came from. Rejected.
- **Practice counts instead of time** (questions answered, cards marked). Honest, but it does not cover reading, narration or chat. Rejected.
- **Keep summing per material and fix the bugs.** Fixes the losses but keeps a number that double counts overlapping time and does not feel like a sitting. Rejected.

## Consequences

- Study time can exceed the sum of what is done in the players, because reading and thinking pauses under 10 minutes count.
- A learner who leaves a quiz for 9 minutes and comes back stays in the same session. Only the two quiz intervals contribute minutes.
- Mobile needs an app build before mobile study time appears. Web needs only a deploy; the Firestore rules for `studyDays` ship with it.
- The older `interactionSessions` collection is no longer written; its TTL removes the documents.
- Days recorded before the switch have no session count, so the Dashboard shows sessions only when at least one day in the range has them.

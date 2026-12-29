# Voice Study and Vapi

Open a document in the StudyForge web or mobile reader and select **Talk**. You can ask questions about the document in English, interrupt the tutor by speaking, mute your microphone, or select **Quiz me** for three spoken practice questions. The quiz ends with spoken feedback and a written recap.

After a call with speech, StudyForge saves a private HTML transcript in **Notes**. Open it from the directory where the call started or from **Notes** in the document reader. A note links back to the document and keeps its original directory when the document moves. Deleting the note, its source document, or its original directory removes the saved transcript. **Notes** also lists scratch pad notes, which follow their document instead (see `CONTEXT.md`).

StudyForge owns document access, call creation, rate limits, and the reader UI. Vapi runs the live tutor. The browser exchanges audio with the call through a Daily room. Firebase handles the setup request and document lookup.

## Mobile Voice Study

The iOS and Android readers use the same Firebase callable, Vapi tutor, and Notes as the web reader. The mobile app joins the server-created room using Daily's native SDK. The clients share session state, quiz and caption handling, and Notes access through `client-data`.

Build the mobile app with Node.js 22.14 or newer and set `NX_PUBLIC_DOCUMENT_VOICE_ENABLED=true` in `.env.local` to show **Talk**. Rebuild the native client for the Daily SDK and microphone permissions. **Notes** are available in the document reader and directory with or without the call flag.

For a USB-connected Android device with local Firebase emulators, use `adb reverse` for Metro and Firebase ports 8081, 9099, 8080, 5001, and 9199. Start Metro with `NX_PUBLIC_USE_FIREBASE_EMULATOR=true` and `NX_PUBLIC_FIREBASE_EMULATOR_HOST=127.0.0.1`. The local report endpoint still needs a public HTTPS URL so Vapi can deliver the transcript.

Test on iOS and Android against a staging Firebase project with a reachable Voice Study webhook. Confirm two-way audio, interruption, mute, caption and quiz delivery, and the recap's heading link. Confirm leaving the reader, locking the device, or backgrounding the app ends the call. Test narration followed by Voice Study and resume narration explicitly after ending the call. Open the saved note on both apps and verify that deletion removes it from both.

## How a call starts

```mermaid
sequenceDiagram
    actor Learner
    participant Web as StudyForge web reader
    participant Callable as startDocumentVoice
    participant Library as Firestore and Storage
    participant Vapi
    participant Room as Daily room

    Learner->>Web: Open a document and select Talk
    Web->>Learner: Request microphone access
    Web->>Callable: Send documentId
    Callable->>Library: Verify access, read source, reserve a call
    Callable->>Vapi: Create a web call with the source excerpt
    Vapi-->>Callable: Return the call ID and room details
    Callable-->>Web: Return validated room details
    Web->>Room: Join with the microphone track
    Web->>Room: Stream microphone audio and send live commands
    Room-->>Web: Stream tutor audio, captions, and quiz events
```

### 1. The reader opens the dialog and asks for the microphone

The **Talk** button appears when the web build has `NX_PUBLIC_DOCUMENT_VOICE_ENABLED=true`, the selected document matches the loaded record, the document is complete, and its content is loaded and nonempty. Older documents with no generation status are eligible. The component is keyed by document ID so navigating to a different document tears down the old call.

The hook requests audio with `getUserMedia({ audio: true })` before creating a room. If permission is denied or the browser returns an unavailable microphone, the dialog gives a setup error at this stage. After acquiring a track, the hook loads `@vapi-ai/web` on demand and calls `startDocumentVoice` through an RTK Query mutation. The request body contains the selected `documentId`.

Reader sources are the [document viewer](../web/src/pages/DocumentViewerPage/DocumentViewerPageContainer/DocumentViewerPageContainer.tsx), the [voice session hook](../web/src/pages/DocumentViewerPage/DocumentViewerPageContainer/DocumentVoiceStudy/useDocumentVoiceStudy.ts), and the [RTK Query endpoint](../web/src/store/api/DocumentVoice/DocumentVoiceApi.ts).

### 2. Firebase authorizes the session and prepares the material

`startDocumentVoice` is a Firebase callable in `asia-east1`. It validates Firebase Authentication and requires a verified email unless the account has a verification exemption. Production callables also use the workspace's App Check settings. The request schema trims the document ID, limits it to 200 characters, and rejects path separators and dot segments.

The backend finds the document under the authenticated user's library. It rejects missing or deleted records, unfinished documents, and documents with no extractable text. It builds the Storage path from the verified user ID, document ID, and content format. This keeps a client-written Storage path out of the server-side read. The library parser handles HTML and legacy Markdown. Voice Study joins the usable text blocks, uses image alt text when available, and drops interactive placeholders. The assistant receives the document title, the first 48,000 characters of the extract, and a flag indicating whether it was truncated. The reader shows an excerpt notice for longer documents.

After reading the document, the service reserves a start in a Firestore transaction at `users/{uid}/apiRateLimits/documentVoice`. The limit is six starts per user in a one-hour window, with a five-second cooldown. A reservation happens before the Vapi request, so a provider failure after that point can consume a start. A blocked request returns `resource-exhausted` with a retry interval.

See the [callable](../functions/ai/src/documents/document-voice.ts), [server-side call service](../libs/backend/documents/src/document-voice-service.ts), and [shared request and response types](../libs/shared-types/src/document-voice.ts).

### 3. The callable creates the Vapi web call

The callable reads `VAPI_PRIVATE_API_KEY` and `VAPI_ORG_ID` as Firebase secrets. The server signs an HS256 JWT with the private key. The token carries the organization ID, a `public` token tag, and a 60-second expiry. It is used as the bearer credential for `POST https://api.vapi.ai/call/web`. The Vapi HTTP request has a 12-second timeout. The callable and the client's callable request each use a 30-second timeout. [Vapi JWT authentication](https://docs.vapi.ai/customization/jwt-authentication) · [Vapi web calls](https://docs.vapi.ai/quickstart/web)

Each payload supplies a transient assistant configuration. `assistantOverrides.variableValues.studySource` holds the source as JSON and fills the `{{studySource}}` prompt variable. The prompt treats the source as reference material, asks for short English replies, and directs the tutor to say when the source does not support an answer.

| Setting                            | Current configuration                                                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Opening turn                       | `assistant-waits-for-user`                                                                                     |
| Speech recognition                 | Deepgram `flux-general-en`, language `en`                                                                      |
| Answer model                       | OpenAI `gpt-4.1-mini`, up to 450 output tokens                                                                 |
| Speech synthesis                   | Vapi voice `Elliot`                                                                                            |
| Speaking and interruption settings | Start wait of 0.1 seconds, interruption settings of 0 words, 0.2 seconds of speech, and 0.5 seconds of backoff |
| Session length                     | Up to 300 seconds                                                                                              |
| Room cleanup                       | `roomDeleteOnUserLeaveEnabled` is enabled                                                                      |

The server checks that Vapi returned a UUID call ID and an HTTPS room URL on a `.daily.co` subdomain, without embedded credentials or a custom port. It accepts `webCallUrl` or `transport.callUrl`. It maps `transport.callToken` to an optional `meetingToken`. The browser gets `success`, `callId`, `joinUrl`, the optional room token, `partialDocument`, and `quizEnabled`. Both signing credentials and the JWT stay on the server.

### 4. The browser joins and manages the conversation

The hook creates the Vapi client with the microphone track and calls `reconnect` with the existing call ID, room URL, and optional meeting token. The empty SDK API token is intentional for this join path. The room already exists by the time the hook calls `reconnect`. Client-side noise cancellation is disabled for this join.

The SDK's speech events drive the speaking indicator. The browser shows only the most recent final user or assistant caption in the dialog. Live audio and interruption handling take place in the Vapi call through the room connection.

Closing the dialog, selecting **End conversation**, leaving the document, or receiving the browser's `pagehide` event releases the microphone and stops the call. An online event within five seconds cancels the browser's offline timer for an established call. A sustained offline event or an SDK error after joining ends the call. A failed join goes through the setup error handler so microphone failures can show the appropriate message. Each async step and SDK listener checks the active call identity to keep events from an old call out of the current dialog.

The dialog shows the five-minute limit while the call is active. It reads Vapi's terminal `status-update` to explain duration and silence timeouts as normal endings and missing microphone audio as a microphone error. When Daily confirms that the room has closed, the dialog can also show a generic normal ending. [Vapi call end reasons](https://docs.vapi.ai/calls/call-ended-reason)

## How the quiz and recap work

The tutor can start a quiz after hearing “Quiz me.” The button makes the same request by sending an SDK `add-message` event with a user message and `triggerResponseEnabled: true`. The button requires both the callable's `quizEnabled` flag and the SDK's `audio` event, which indicates the assistant's media is ready for the command. The request stays inside the same call. [Vapi client-side tools](https://docs.vapi.ai/tools/client-side-websdk)

The prompt asks for three questions, one at a time. It tells the tutor to wait for an answer, ground feedback in the document, stay on the current question for a hint or retry, and count an explicit skip as a topic to review. At the end it asks for a spoken recap and a return to regular document questions. The model makes the spoken assessment.

Vapi sends `tool-calls` messages to the browser. These two asynchronous client-side tools update the dialog.

| Tool                      | Effect                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `startVoiceQuiz`          | Opens quiz progress at zero completed questions                                                                                                |
| `recordVoiceQuizProgress` | Supplies one or more finished questions with a question number, topic, `understood` or `review` outcome, feedback, and optional source heading |

The parser accepts tool arguments as an object or JSON string and validates them with the shared schema. The hook merges results by question number and sorts them for display. This supports both individual answers and batches, including a final batch that fills in an earlier missed update. Duplicate question numbers in a single payload are invalid. Across messages the first accepted result for a question is kept. The written recap appears once the browser has three distinct results. If a call ends earlier, completed answers remain available in the open dialog.

A recap section action appears when the heading matches exactly one visible heading in the open document after whitespace and case normalization. During a call the action reads **End call and review [heading]**. Selecting it closes the dialog and focuses and scrolls to the heading. Captions and results live in the dialog's local state and clear when a new call starts.

See the [browser event parser](../web/src/pages/DocumentViewerPage/DocumentViewerPageContainer/DocumentVoiceStudy/voiceQuizEvents.ts), [dialog](../web/src/pages/DocumentViewerPage/DocumentViewerPageContainer/DocumentVoiceStudy/DocumentVoiceStudy.tsx), and [recap component](../web/src/pages/DocumentViewerPage/DocumentViewerPageContainer/DocumentVoiceStudy/VoiceQuizRecap.tsx).

## How the transcript is saved

Before creating a call, StudyForge records the verified learner, document, and starting directory in a short-lived server-only session. It supplies a per-call webhook credential to Vapi and binds the returned Vapi call ID to that session before returning room details to the browser.

Vapi sends `end-of-call-report` after the conversation ends. The `documentVoiceReport` function verifies the credential and call ID, then saves the speaker turns as escaped HTML. A call with no spoken content creates no note. A call that ends early can still save the transcript it has. The browser can be closed when the report arrives. Firestore saves the metadata, HTML, and processed marker in one transaction, so delivery retries cannot create duplicates or restore a deleted note. [Vapi end-of-call reports](https://docs.vapi.ai/server-url/end-of-call-report)

## Data handling and configuration

- **Credentials.** Keep the Vapi private key and organization UUID in the Functions secret configuration. Treat the room URL and optional meeting token as session credentials in logs and screenshots.
- **Call data.** Vapi receives the selected excerpt and microphone audio. StudyForge holds the current caption and quiz results in memory and saves the final transcript for the learner. The call disables audio and video recording, detailed Vapi call logging, and automatic summary and success evaluation. The Vapi organization’s retention settings govern its copy of the transcript and other provider records. [Vapi retention settings](https://docs.vapi.ai/observability/logs/overview)
- **Live control.** The assistant enables live control for the quiz button, requires authentication on the HTTP control URL, and disables listen monitoring. The quiz tools update the browser. The only event sent to the StudyForge webhook is the final call report.
- **Deployment.** Firebase Secret Manager supplies the two Vapi secrets in production. The webhook defaults to `https://asia-east1-<project-id>.cloudfunctions.net/documentVoiceReport`. Use `VAPI_VOICE_STUDY_WEBHOOK_URL` in the Functions environment to override it. Release the webhook, cleanup triggers, Firestore rules and indexes with the app. The web build flag remains `NX_PUBLIC_DOCUMENT_VOICE_ENABLED`. [Release workflow](../.github/workflows/release.yml) · [Hosting configuration](../firebase.json)

## Work locally

Use Node.js 22, Java 21, and the installed workspace dependencies. The app and Firebase services can run locally. A live smoke test still creates a real Vapi call, so use a test document and an organization with access to the configured providers.

1. Use [`.env.example`](../.env.example) for the public Firebase settings in `web/.env` and [`functions/.env.example`](../functions/.env.example) for `functions/.env`. Match `NX_PUBLIC_FIREBASE_PROJECT_ID` to the emulator project in [`.firebaserc`](../.firebaserc). For the demo fixtures, use `study-forge-202604.appspot.com` for both the web `NX_PUBLIC_FIREBASE_STORAGE_BUCKET` and the Functions `STORAGE_BUCKET`.
2. Create or update the ignored file `functions/.secret.local` with the organization's private Vapi key and organization UUID. The UUID is available in the Vapi dashboard under **Manage → Org Settings**. Restart the Functions emulator after updating these values.

   ```dotenv
   VAPI_PRIVATE_API_KEY=<private-api-key>
   VAPI_ORG_ID=<organization-uuid>
   ```

3. For a live Vapi call using the emulator, set `VAPI_VOICE_STUDY_WEBHOOK_URL` in `functions/.env.local` to a public HTTPS URL forwarding to `/study-forge-202604/asia-east1/documentVoiceReport` on the Functions emulator. Vapi cannot deliver to a private emulator address. From the workspace root, build the Functions bundle and start the emulators. Use the same project ID for the web app, CLI, and test fixtures.

   ```bash
   NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:build
   yarn firebase emulators:start --project study-forge-202604 --only auth,firestore,functions,storage
   ```

4. In another terminal, seed the local account and sample documents, then start the web app with Voice Study enabled.

   ```bash
   yarn tsx scripts/seed-setup/setup-seed-data.ts
   NX_DAEMON=false NX_ISOLATE_PLUGINS=false \
     NX_PUBLIC_USE_FIREBASE_EMULATOR=true NX_PUBLIC_DOCUMENT_VOICE_ENABLED=true \
     yarn nx run web:dev
   ```

5. Sign in to the local app at `http://localhost:4200` as `test@example.com` with the emulator password `Test123456!`. Open **Machine Learning** at `http://localhost:4200/document/perfect-doc-ml`, then select **Talk**.

### Smoke tests

- Grant microphone access. Ask “What is supervised learning?” and measure the time from the end of your question to the first assistant audio. Measure room connection time separately, from opening **Talk** to **Listening**.
- Interrupt a longer answer with a different question. Check that the tutor responds to the new question and the caption updates.
- Select **Quiz me**, ask for a hint, and retry the same question. Finish the quiz with at least one skipped question. Check that the recap includes all three topics and marks the skipped topic **Review**. Open a matched source heading and confirm the reader focuses it.
- Deny microphone access and check the permission message. Simulate a short offline interval and then a sustained one. Confirm the first leaves the session available if the SDK recovers and the second releases the microphone and offers a retry.
- Close **Talk** or switch documents during a call. Confirm that the microphone stops and captions from the former session disappear. Repeat on a mobile browser to verify mobile web behavior.
- End a call after a spoken exchange and open the directory’s **Notes** tab. Confirm one transcript appears, both speakers are shown, and the source link opens the original document. Repeat by closing the browser mid-conversation. Confirm a silent call creates no note.

The automated tests exercise the reader flow and the server-side request without creating a real Vapi call.

```bash
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run web:test DocumentVoiceStudy
TZ=UTC NX_DAEMON=false NX_ISOLATE_PLUGINS=false \
  yarn nx run agent:test libs/backend/documents/src/document-voice-service.spec.ts
yarn test:firestore-rules
```

### Troubleshooting

| Symptom                                        | Check                                                                                                                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Talk** is missing                            | Confirm the flag reached the web build. Check that the saved document is complete and its content loaded in the reader.                                                                                  |
| The local callable returns a CORS or 404 error | Check that the browser's Firebase project ID matches the emulator project and that `startDocumentVoice` loaded in the Functions emulator.                                                                |
| Voice Study is currently unavailable           | Check that `functions/.secret.local` contains both values and the organization ID is a UUID. Read the Functions logs for the failure stage.                                                              |
| Vapi rejected call creation                    | Check the project's Functions logs for the provider status. Check the Vapi credential pair, balance, and provider availability.                                                                          |
| The browser connects but has no audio          | Check browser microphone and playback permissions and the browser console for SDK or room-connection errors. In production, check that Hosting's content security policy permits the room's connections. |
| **Quiz me** is missing                         | Confirm the callable returned `quizEnabled` and the assistant's audio became ready.                                                                                                                      |
| The recap lacks a section link                 | Check that the returned section heading has exactly one visible match inside the document content.                                                                                                       |
| A retry is rate-limited                        | Wait out the cooldown or hourly window. The callable includes `retryAfterSeconds` in the error details.                                                                                                  |
| A transcript is missing | Check the Vapi webhook delivery status and the `documentVoiceReport` Functions logs. A saved note produces the `saved` outcome. Check whether the call contained speech and whether its source document and starting directory still exist. |

# Voice Study

Open a document in the web reader and select **Talk** to ask about it in English or say “Quiz me.” The dialog shows connection status and the latest caption. You can interrupt the tutor by speaking, mute your microphone, or end the conversation from the dialog.

The Firebase callable verifies the learner and reads the selected document from that learner’s library. It creates a transient [Vapi web call](https://docs.vapi.ai/api-reference/calls/create) with a text extract from that document. The browser receives only the room details and joins it through the Vapi Web SDK. The tutor uses Deepgram Flux native turn detection, GPT-4.1 mini, and the Vapi Elliot voice. The session is read-only and ends after five minutes at most. Voice Study uses the first 48,000 characters of extracted text and tells the learner when the extract is partial. Each learner can open up to six sessions per hour.

Vapi receives the document text and microphone audio to run the session. StudyForge keeps captions in the dialog for the current conversation. The Vapi call disables recordings, transcript artifacts, detailed call logs, and automated analysis. Vapi account-level retention settings govern other provider records. [Vapi retention settings](https://docs.vapi.ai/observability/logs/overview)

## Enable the feature

- For local testing, set `NX_PUBLIC_DOCUMENT_VOICE_ENABLED=true` in the web environment and put `VAPI_PRIVATE_API_KEY` and `VAPI_ORG_ID` in `functions/.secret.local`. Find your organization ID in **Manage → Org Settings**. StudyForge signs a short-lived token on the server to create the browser call. [Vapi JWT authentication](https://docs.vapi.ai/customization/jwt-authentication)
- In production, provision `VAPI_PRIVATE_API_KEY` and `VAPI_ORG_ID` in Firebase Secret Manager before deploying `startDocumentVoice`. Set the GitHub Actions variable `NX_PUBLIC_DOCUMENT_VOICE_ENABLED` to `true` for the CI web build that exposes the button. The Vapi account must have a funded balance and access to the configured providers.
- For a live smoke test, ask a question specific to the current document, ask for a practice question, then interrupt while the tutor speaks. Close the dialog and confirm the microphone releases. Repeat with a denied permission and while switching to a different document.

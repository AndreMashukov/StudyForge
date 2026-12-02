# StudyForge MCP

Connect Codex, Cursor, or Claude Code to `https://asia-east1-study-forge-202604.cloudfunctions.net/mcp` using a key from **Settings → API Keys**. The server uses stateless Streamable HTTP and authenticates each call with `Authorization: Bearer <StudyForge API key>`. A key grants access to its owner's library. Missing, invalid, and revoked keys receive HTTP 401. [API key verifier](../libs/backend/core/src/lib/api-key-auth.ts)

## Library parity

| Capability | External API | Workspace agent | MCP |
| --- | --- | --- | --- |
| Browse and create directories | List, tree, details, contents, create | List, create | `list_directories`, `get_directory`, `get_directory_contents`, `create_directory` |
| Browse and read documents | Filtered listings, metadata, content | List and read content | `list_documents`, `get_document`, `get_document_content` |
| Generate documents | Notes, AI Prompt, screenshot | AI Prompt | `save_document`, `generate_document_from_prompt`, `generate_document_from_screenshot` |
| Manage saved prompts | List, read, create, edit, resolve and attach | List, create, edit, attach, detach, use blueprints | `list_rules`, `get_rule`, `create_rule`, `update_rule`, `get_directory_rules`, `attach_rule_to_directory`, `detach_rule_from_directory`, `search_rule_blueprints`, `create_rule_from_blueprint` |
| Browse study artifacts | List and read quizzes, diagram and sequence quizzes, flashcards, and slides | List all six kinds | `list_artifacts` and `get_artifact` for all six kinds |
| Generate and edit artifacts | Generate five kinds, accept supplied slide images, edit diagram quizzes | Generate all six kinds | `generate_quiz`, `generate_diagram_quiz`, `generate_sequence_quiz`, `generate_match_quiz`, `generate_flashcards`, `generate_slide_deck`, `update_diagram_quiz` |
| Find and present library material | — | Search indexed user knowledge and display item cards | `search_knowledge` and tool results with StudyForge links |
| Read quiz performance | — | Statistics and answer details | `get_quiz_statistics`, `get_quiz_answer_details` |

Deletion and Workspace agent chats are outside this release. The [External API implementation](../functions/src/endpoints/external-api.ts) and [Workspace agent tool definitions](../libs/backend/agent/src/tools/create-agent-tools.ts) define the parity baseline. See [ADR 006](adr/006-direct-agent-tool-calls.md) for the relationship between the catalogs.

## Generation and uploads

1. Use a unique `requestId` for each generation request. Repeat the same inputs and ID to recover the original record, even when the first response was interrupted. A changed payload with the same operation and ID returns an `already-exists` error.
2. Pass the destination directory for documents. For artifacts, pass one to five completed source document IDs from the same directory. Use `additionalPrompt` for extra artifact instructions, and `ruleIds`, `additionalRuleIds`, and `ruleResolutionMode` to select saved prompts.
3. For a local file, call `prepare_generation_upload` with its filename, MIME type, byte size, and purpose. PUT the raw file bytes to the returned `uploadUrl` with the returned headers. Treat the upload credential as private. Uploads expire after 30 minutes while unclaimed.
4. Use `screenshotUploadId`, `attachmentUploadIds`, or `imageUploadIds` in the matching tool. Slide images go in deck order. Each successful job claim binds its files to that job, and retrying the same submission uses that record.
5. Check the returned document or artifact ID with `get_document` or `get_artifact`. Completed records have a StudyForge link. Use `nextOffset` to continue reading long document or artifact content and `nextCursor` to continue listing.

For a document followed by an artifact, save the returned `documentId` and check it with `get_document`. Once the status is `completed`, call the artifact tool with that ID in `documentIds` and its own `requestId`.

| Upload purpose | Accepted file types | Maximum per file |
| --- | --- | --- |
| `screenshot` | PNG, JPEG, WebP | 10 MiB |
| `prompt-attachment` | Plain text or Markdown in UTF-8 | 5 MiB, up to five attachments |
| `slide-image` | PNG, JPEG, WebP, GIF | 5 MiB |

Direct and direct-with-repair AI Prompt generation can use up to 800,000 characters across all attachments. MCP checks this limit before claiming the uploads.

## Client setup

Use environment references for the endpoint and key. The deployed function URL is `https://asia-east1-<project-id>.cloudfunctions.net/mcp`. The emulator URL is `http://127.0.0.1:5001/<project-id>/asia-east1/mcp` and uses a key from the emulator's Firestore. Launch Claude Code with both variables set and verify the connection in `/mcp`. [Claude Code MCP configuration](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcpjson)

```json
{
  "mcpServers": {
    "studyforge": {
      "type": "http",
      "url": "${STUDYFORGE_MCP_URL}",
      "headers": {
        "Authorization": "Bearer ${STUDYFORGE_API_KEY}"
      }
    }
  }
}
```

## Release verification

Run the Functions typecheck, lint, and build through Nx. In the Firebase emulators, verify tool discovery, library writes and reads, rejected cross-account access, revoked keys, upload validation, and repeated generation submissions. Review the Firebase CI release plan for the MCP endpoint, generation worker, and cleanup schedule. After deployment, verify discovery and a queued document in Codex, Cursor, and Claude Code. [Release workflow](../scripts/release/README.md)

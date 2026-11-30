# StudyForge MCP v1 implementation plan

Claude Code users can browse their StudyForge library, read documents, and submit notes for StudyForge to turn into a learning document. They connect to a remote `/mcp` endpoint using a key created in Settings → API Keys. A valid key grants access to the available MCP tools across its owner's library.

## Server and authentication

- Add a Firebase Functions v2 HTTPS export named `mcp` in `asia-east1`. Implement it in TypeScript using the official MCP SDK with stateless Streamable HTTP and JSON responses. Let the SDK handle protocol negotiation, discovery, and tool calls. Verify that the Firebase adapter passes the parsed request body correctly, and validate the `Origin` header when present. [MCP TypeScript SDK](https://ts.sdk.modelcontextprotocol.io/server) · [MCP transport specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) · [External API function](../functions/src/endpoints/external-api.ts)
- Accept `Authorization: Bearer <StudyForge API key>` on every request. Share the existing hashed key lookup, active check, and last-used update with the External API. Return `401` for missing, invalid, or revoked credentials. Use the verified `userId` and key ID for ownership checks and rate limiting. [API key verifier](../libs/backend/core/src/lib/api-key-auth.ts)
- Register an explicit tool catalog with per-request authentication context. Reuse suitable workspace-agent tool contracts and the underlying backend services. Give MCP tools explicit IDs for inputs the workspace agent can infer from UI state. Validate inputs, annotate which tools are read-only, and return structured results with tool errors Claude Code can act on. Keep credentials and document bodies out of MCP request and tool logs. [ADR 006](adr/006-direct-agent-tool-calls.md) · [Workspace agent tools](../libs/backend/agent/src/tools/create-agent-tools.ts)

## Tool catalog

| Tool | Contract |
| --- | --- |
| `list_directories` | List top-level directories or children of a supplied parent ID. Return IDs and names. Validate an explicit parent ID before listing children. |
| `list_documents` | List document summaries with an optional directory ID and cursor. Reuse `DocumentCrudService.listDocuments` for pagination. |
| `get_document` | Return metadata, an app link, and generation status for a document ID. Treat older records without a generation status as completed. |
| `get_document_content` | Read up to 20,000 characters of a completed document. The result reports truncation. |
| `save_document` | Submit `title`, `content` containing up to 250,000 characters of source notes, `directoryId`, and `requestId` for AI processing. Return the document's ID, app link, and generation status. |

## Document creation

1. Extract the `POST /documents` submission logic into a shared server-side operation used by REST and MCP. Validate the MCP destination and input size before reserving credits. Use the same per-user and per-key generation limits, credit policy, and failure handling. [External API reference](EXTERNAL_API.md) · [External API implementation](../functions/src/endpoints/external-api.ts) · [Generation limits](../libs/backend/generation/src/generation-limits.ts)
2. Create a pending document and enqueue the existing `documentFromContent` job. The worker transforms the notes into a StudyForge learning document and applies the destination's effective rules. Claude Code can use `get_document` to check for `pending`, `completed`, or `failed`. The app link uses the existing `/document/:documentId` route. [Document processing](../libs/backend/documents/src/document-agent/document-agent-runner.ts) · [Web routes](../web/src/app/app.tsx)
3. Make MCP submission safe to retry. Atomically claim the request in Firestore using the authenticated user and request ID, and store the input fingerprint and stable reservation, document, and job IDs. Extend the shared helpers to support those IDs and reuse the existing job ID as the Cloud Tasks task ID. A retry with the same payload returns the original submission or its current status. Reject a reused request ID with different input. Test concurrent retries and interrupted submissions at each step. [Credit reservations](../libs/backend/core/src/services/usage-limits-service.ts) · [Generation task queue](../libs/backend/generation/src/generation-task-queue.ts)

## Claude Code setup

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

## Implementation and release checks

1. Add the endpoint and read tools first. Verify tool discovery and calls from Claude Code against the Firebase emulator. Test missing, invalid, and revoked keys, access with two different users, nested directories, cursor pagination, and bounded content results.
2. Add the shared document submit operation and `save_document`. Verify REST response compatibility, credit and rate-limit errors, one document per retried request, settlement or refund on job completion or failure, and visibility in the chosen StudyForge directory.
3. Run `functions:typecheck`, `functions:lint`, and `functions:build` through Nx. Check that the release plan recognizes the new `mcp` export and accounts for the shared REST change. Verify the function identity can enqueue the existing generation task, then use the Firebase CI release workflow and repeat a browse, read, and save smoke test against the deployed endpoint. [Release workflow](../scripts/release/README.md)

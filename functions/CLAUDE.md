# functions — StudyForge

Firebase Functions v2 (Node 22), region `asia-east1`. Callables consumed by web via RTK Query.

## Commands

```bash
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:lint
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:build
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:serve
```

Deploy only when explicitly requested: `yarn nx run functions:deploy`.

## Must Follow

- Thin `onCall` endpoints — domain logic in `@study-forge/backend-*`
- Validate `request.auth`; return `{ success: boolean, ... }` envelopes
- `defineSecret('GEMINI_API_KEY')` — never hardcode
- Shared contracts from `@shared-types`
- Emulator `--project` MUST match `NX_PUBLIC_FIREBASE_PROJECT_ID`

## Backend libs

Firebase adapters live in feature folders under `functions/src/` and `functions/ai/src/`; their entry points register the existing Firebase export names. Feature implementations live in `libs/backend/` and shared contracts in `libs/shared-types/`.

| Concern | Package |
|---------|---------|
| Auth, paths, rate limits | `@study-forge/backend-core` |
| Gemini / LLM | `@study-forge/backend-llm` |
| Generation jobs | `@study-forge/backend-generation` |
| Documents | `@study-forge/backend-documents` |
| Directories / rules | `@study-forge/backend-directories` |
| Artifacts | `@study-forge/backend-artifacts` |
| Artifact evaluations and golden datasets | `@study-forge/backend-evaluations/*` |
| Billing, usage quotas, provider cost | `@study-forge/backend-billing/*` |

Never import `@study-forge/backend-*` from `web` or `admin`.

## LangGraph artifact pipelines

Path-scoped constraints: `.claude/rules/langgraph-artifact-pipeline.md`. Load the `langgraph-artifact-pipeline` skill when you change graph state, nodes, routing, or the runner. CI uses esbuild; run `tsc -p functions/tsconfig.json --noEmit` before you call a LangGraph change done.

## Reference

- Path rule: `.claude/rules/firebase-functions.md`
- ADR: `docs/adr/001-backend-nx-libraries.md`
- Agent: `functions-reviewer`

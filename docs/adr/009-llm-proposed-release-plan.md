# ADR 009: An LLM proposes the Release plan; code validates it; it runs unattended

## Status

Accepted (2026-11-18)

## Context

Functions were deployed by hand, and CI only deployed Hosting. All functions ship in one esbuild bundle, so a bundle hash can't say which functions changed. Releases sometimes need more than code: Firestore indexes, a Cloud Run invoker grant for a new callable (missing grants caused the `FirebaseError: internal` outage in `FIREBASE_FUNCTIONS_V2_IAM_FIX.md`), or a backfill script from `scripts/migrations/`. Nothing recorded which of those scripts had already run.

## Decision

`.github/workflows/release.yml` builds a **Release plan** in two halves:

- **Deterministic facts** include Nx affected for web, rule and index changes, and a comparison of each function's esbuild output between release revisions. The comparison includes shared startup code. Code also checks deployment settings, codebase membership, deployed functions, secrets, and the **Migration ledger**.
- **LLM proposal**: MiniMax M3.1 Flash directly on MiniMax, called through `@anthropic-ai/sdk` against MiniMax's Anthropic-compatible `/anthropic/v1/messages`. The key, base URL, and model use `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, and `ANTHROPIC_MODEL`. It is one call with no tools, and it may only *add*: extra functions, allowlisted resource-level IAM grants, and which tagged pending migrations to run. A pending migration tagged `@release-required` runs whether or not it is proposed.

Code validates the proposal against allowlists and merges it with the deterministic floor. The result runs **unattended** in this order. Rules and indexes start first, followed by pre-functions migrations, functions, IAM, post-functions migrations, Platform agent knowledge publishing and indexing, and web. Function deployment uses a matrix of affected codebases from the same validated plan, limited to two concurrent jobs and batches of at most ten functions. All lanes must succeed before IAM, post-functions migrations and Hosting. The plan schedules knowledge publishing when `docs/workspace-agent-knowledge-base.md` changes.

## Considered Options

- **LLM decides everything from the diff**: rejected. A hallucinated "web only" would silently skip a functions deploy.
- **Claude Agent SDK with read-only tools**: rejected in favour of a single Messages call. It is cheaper and simpler, and the deterministic facts carry what the model would otherwise read.
- **Approval gate before `--write` migrations**: rejected. Releases are fully unattended. Safety comes from the Migration ledger, which records a script only after `--write` succeeds, from phase tags in the scripts, and from the mandatory dry-run before `--write`. If `--write` or the ledger write fails, the next release runs the script again, so every migration must be idempotent (`scripts/migrations/README.md`).
- **Deterministic fallback when the LLM fails**: rejected. If the planner fails or returns an invalid plan on every attempt (errors are fed back between attempts), the release fails and nothing deploys.
- **Long-lived service account key**: rejected for Workload Identity Federation. The deploy SA trusts only `refs/heads/main`, and a separate read-only SA serves planning and PR previews.

## Consequences

- A MiniMax outage blocks every release, web-only ones included. `workflow_dispatch` with `deploy_all=true` skips the LLM.
- The pipeline never deletes functions or indexes and never grants project-level IAM. These appear in the plan as manual actions.
- Changes to shared build inputs select all functions. A root `package.json` or `yarn.lock` change does so only when a bundled package or build tool may resolve differently, or when the check can't tell. Changes to a codebase's runtime dependencies or deployment configuration select its functions. Application, AI and Support functions have separate deployment packages and retain their original Firebase function names.
- Index builds aren't awaited, so a new query can fail with `FAILED_PRECONDITION` for a few minutes after a release.
- Each migration script declares `@release-phase pre-functions|post-functions`. Untagged scripts never run automatically.

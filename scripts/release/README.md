# Release pipeline

`.github/workflows/release.yml` ships the web app, Cloud Functions, Firestore rules and indexes, migrations, and Platform agent knowledge to `study-forge-202604`. The reasoning behind it is in [ADR 009](../../docs/adr/009-llm-proposed-release-plan.md), and the terms are defined under **Release** in `CONTEXT.md`.

| Event | What runs |
|---|---|
| PR → `main` | Plan only. A sticky PR comment shows the **Release plan** or why it was skipped. |
| push → `main` | test and plan → prepare → parallel function deployments → finish, unattended. Mobile-only and admin-only changes run the affected tests and skip production planning and deployment (admin deploys through Firebase App Hosting). When the plan skips every target, production jobs do not start. |
| `workflow_dispatch` | Same as push. `deploy_all=true` skips the LLM and ships everything. |

The no-production check uses the same Git range as the planner. It skips production
release work when the range is nonempty and every changed path is under
`mobile-capture/`, `libs/mobile-ui/` or `admin/`. On a push, the range starts at the last
successful release, so earlier unreleased changes still count. An explicit
`deploy_all=true` bypasses the no-production check.

## How a plan is made

```
facts.ts  ── deterministic ──►  facts.json  ──►  plan.ts ──►  plan.json / plan.md
   │                                                │
   ├ changed files since last successful release    ├ LLM proposal (MiniMax M3.1 Flash,
   ├ web? nx affected `web` / firebase.json hosting │   @anthropic-ai/sdk → /v1/messages, no tools)
   ├ rules/indexes? file changed                    ├ validateProposal(): allowlists, known names
   ├ per-function compiled JavaScript and codebase  │   invalid → errors fed back (3 tries) → still invalid = FAIL
   │   compared against the release base            └ mergePlan(): deterministic floor ∪ LLM additions
   ├ deployed functions, secrets (gcloud)
   └ Migration ledger + script phase tags
```

| Decision | Who decides |
|---|---|
| Build and publish web / deploy rules and indexes | Code |
| Publish and re-index Platform agent knowledge | Code checks whether `docs/workspace-agent-knowledge-base.md` changed and gives the LLM the result for its summary. |
| Functions with changed code, new exports, codebase moves, broader deploys after package or toolchain changes | Code |
| Functions affected through stored data or messages | LLM, limited to existing exports |
| Public `run.invoker` for new callable/HTTPS functions (not for HTTPS functions whose `invoker` option is non-public) | Code |
| Other IAM | LLM, limited to `run.invoker`→function, `cloudtasks.enqueuer`→task queue, `pubsub.publisher`→topic, granted to this project's SAs or its Google service agents. Never `allUsers`. |
| Which migrations run | LLM, only from pending scripts that carry a `@release-phase` tag. A pending script also tagged `@release-required` always runs. |
| Migration phase | The script's own tag |
| Deleting functions or indexes, project-level IAM | Nobody. Listed as **manual action needed**. |

**Blockers** fail the release before anything deploys. They include a missing secret for a planned function, an unseeded Migration ledger, or a changed knowledge source that was deleted or emptied. An LLM failure also fails the release.

## Deploy order

Preparation builds and validates everything first, then uploads the compiled artifacts for the same release revision. Production changes start after those artifacts are available. The function matrix contains one job per affected codebase, with at most two running concurrently. Each job uses batches of at most ten selected functions. A batch failure stops that lane, the remaining lanes can finish, and IAM, post-functions migrations and Hosting require every function lane to succeed. Rules and migrations run once per release. Releases with zero selected functions skip the matrix and can proceed to the finish job.

There's no automatic rollback. Re-running the latest run is safe; re-running an older run fails before deploying, because the run for the newer commit covers its changes. The revision guard also runs on retried matrix and finish jobs, which may reuse the successful prepare job.

1. Rules and indexes. Index builds aren't awaited, and indexes are never deleted.
2. `pre-functions` migrations: dry-run, then `--write`, then the ledger entry.
3. Functions, using explicit codebase-qualified selectors such as `--only functions:ai:generateQuiz`. New retry-enabled event workers deploy in separate forced batches before the regular batches in their codebase.
4. IAM grants.
5. `post-functions` migrations.
6. Platform agent knowledge, when `docs/workspace-agent-knowledge-base.md` changed. The release publishes the Markdown to Firestore and waits for `indexPlatformAgentKnowledgeDocument` to index that revision.
7. Web (Hosting). Nx marks whether to build the web app. The deploy job compares the built upload files and Hosting configuration with a fingerprint stored in the live release message. If both match, it records a skip without publishing a new version. Missing fingerprints, unsupported Hosting configurations, and `deploy_all` retain normal publishing. Changes to rewrites or headers change the fingerprint even when the files match.

Set the `RELEASE_WORKSPACE_KNOWLEDGE_DOCUMENT_ID` Actions secret in the `production` environment to the ID of the original document in `platformAgentKnowledgeDocuments`. The release updates that record in place and fails if the configured document is missing. It uses the document's existing publisher to resolve the embedding route. The optional `RELEASE_WORKSPACE_KNOWLEDGE_USER_ID` secret selects a different publisher, whose Firestore user group needs an `agentKnowledgeEmbedding` route.

## Functions codebases

| Codebase | Entry point | Functions |
|---|---|---|
| `default` | `functions/src/index.ts` | Account, billing, API, library search and health |
| `ai` | `functions/ai/src/index.ts` | Generation, document processing, agents and artifact evaluations |
| `support` | `functions/support/src/index.ts` | Support CDC |

Each codebase has its own runtime package, lockfile and built bundle. The shared Nx build compiles the codebases concurrently. The release compares JavaScript for each exported function at the base and head, including the initialization code from its entry point. When the compiled output differs, the comparison ignores the order of uniquely named, hoisted top-level function declarations while preserving declaration bodies, other statement order, and the directive prologue. PR previews show the previous file-level graph count alongside the comparison.

Changes to runtime dependencies or deployment configuration select the affected codebase. Changes to shared build inputs still select all codebases.

A change to the root `package.json` or `yarn.lock` selects all codebases only when it can change a function bundle: a package bundled from the root `node_modules` or a build tool (`FUNCTION_TOOLCHAIN_PACKAGES` in `config.ts`) resolves differently, or a `package.json` setting other than dependencies changes. Adding a UI-only package selects nothing. If the check can't tell, it selects every function. `root-dependencies.ts` has the rules.

Adding exact TypeScript aliases with no overlap with existing aliases uses the compiled comparison. If comparison fails, the planner selects every function in the affected codebase. A change in codebase selects the existing function for an update, including when its JavaScript is identical.

## First-time setup

1. `scripts/release/setup-release-identity.sh` (as a project owner). It creates the WIF pool and both service accounts, then prints the `gh variable set` commands.
2. `gh secret set ANTHROPIC_API_KEY` and enter the MiniMax key at the prompt. Optional repository variables: `gh variable set ANTHROPIC_BASE_URL --body "https://api.minimax.io/anthropic"` and `gh variable set ANTHROPIC_MODEL --body "MiniMax-M3.1-Flash"`.
3. `ANTHROPIC_API_KEY=… yarn release:smoke-llm`. This confirms `MiniMax-M3.1-Flash` answers on MiniMax's `/anthropic/v1/messages`. Set `ANTHROPIC_BASE_URL` and `ANTHROPIC_MODEL` locally to test custom values. These match the workflow's repository variables; when unset, the defaults are `https://api.minimax.io/anthropic` and `MiniMax-M3.1-Flash`. See [MiniMax's Anthropic SDK guide](https://platform.minimax.io/docs/api-reference/text-anthropic-api).
4. `firebase functions:artifacts:setpolicy --project study-forge-202604 --location asia-east1 --days 7`
5. `gcloud auth application-default login && yarn release:seed-ledger --write`
6. Run **Release** manually with `deploy_all=true`. With no earlier successful run there's no base to diff from, so ship everything once. (A push-triggered plan with no successful run on record fails rather than guessing a base.)

The seed refuses to run twice, and refuses while `scripts/migrations/` has uncommitted changes.

## Local use

```bash
yarn nx run functions:build
yarn tsx scripts/release/facts.ts --base origin/main --head HEAD --out .release/facts.json --offline --preview
ANTHROPIC_API_KEY=… yarn tsx scripts/release/plan.ts --facts .release/facts.json --out .release/plan.json --summary .release/plan.md --preview
yarn release:test && yarn release:typecheck
```

`--offline` skips the GCP reads, so "new function" detection and pending migrations are best-effort.

For local Firebase emulation, `functions:serve` links the existing local Functions environment and secret files into the AI codebase when it has no override of its own. For a direct `firebase emulators:start`, run `node functions/scripts/link-ai-emulator-env.mjs` first.

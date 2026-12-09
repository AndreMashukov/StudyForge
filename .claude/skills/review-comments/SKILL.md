---
name: review-comments
description: Review the current changes (uncommitted diff, branch, or PR) in both apps, SF (study-forge) and SFS (sf-support), plus the integration between them, and report each finding as an inline-style review comment — severity label, bold imperative title, problem paragraph, fix paragraph, anchored to a file:line link. Use when the user asks to review changes, review a diff/branch/PR, or wants review comments "in this format".
allowed-tools: Bash, Read, Grep, Glob
argument-hint: [path | branch | PR number]
---

# Review Comments

Review code and infrastructure changes (application code, Python, Terraform and deploy scripts) for real defects and report them as inline review comments, one per finding. This skill only reports. Do not edit files unless the user asks for fixes afterwards.

## 1. Pick the target

The workspace holds two apps in separate git repos: **SF** (`study-forge/`, the StudyForge web app, admin and Firebase Functions) and **SFS** (`sf-support/`, the StudyForge Support service in Python). `StudyForge-*` folders are SF worktrees. Run git commands from inside the repo that owns the changes, not from the workspace root.

Always check both apps. Run `git status --short` in `study-forge/` and in `sf-support/`, even when the user only names one or the open file is in one. Review every repo that has changes.

| Argument | Diff to review |
|----------|----------------|
| none, uncommitted changes exist | `git diff HEAD` plus untracked files (`git status --short`, read every `??` file) |
| none, clean tree on a feature branch | `git diff main...HEAD` |
| branch name | `git diff main...<branch>` |
| PR number | `gh pr diff <n>` (use `gh pr view <n>` for context) |
| path | the uncommitted diff limited to that path |

Review each repo separately and label the sections `## SF (study-forge)` and `## SFS (sf-support)`. Use the same argument in both repos when it applies, for example the same branch name. If the target is still ambiguous, say which diff you reviewed in each repo.

## 2. Build context before judging

- Read each changed file around the hunks, not only the diff lines.
- For every changed or new exported function, `grep` its callers. Many real bugs are a change in one place breaking a caller somewhere else, such as an internal helper whose output now reaches users.
- Compare with the previous behavior (`git show HEAD:<file>`). Regressions on a path that used to be safe count as findings.
- Read the repo's `CLAUDE.md` "Must Follow" list and any nested `CLAUDE.md` or `.claude/rules/` file that matches the changed paths. Breaking those rules is a finding.

## 3. What to look for

Look for correctness and regressions first, then rules, then cleanups:

- New failure paths: unguarded awaits and network calls, lost results on error, cancellation errors that get swallowed or turned into something else.
- Internal data reaching users: debug or evidence text, raw JSON, or prompts ending up in user-facing replies or fallbacks.
- Unbounded growth: per-item caps with no total cap, context or prompts that grow with each step, unbounded loops or retries.
- Heuristics such as regexes or keyword checks: false positives (numbers, possessives, negations like "don't …") and false negatives (plurals, synonyms).
- Contract mismatches: provider or API requirements (for example tool messages without tool declarations), schemas, or `@shared-types` envelopes.
- Progress and UX: missing status events or heartbeats around slow calls, copy aimed at the wrong reader.
- Infrastructure as code (Terraform, Pulumi, deploy scripts):
  - Name collisions: a new resource whose name or ID another root, a legacy module or a live object already uses. Check whether the first apply would return `ALREADY_EXISTS` and whether that resource is imported.
  - Ownership moves: `removed`, `moved` and `import` blocks. Confirm that every resource leaving one state is adopted by the other, not created again.
  - Immutable fields (filters, names, regions) that differ from the live object and force a replacement, and whether `prevent_destroy` blocks it.
  - Partial applies: the first apply fails halfway and nothing is rolled back.
  - Defaults that undo live state: a variable that defaults to the "off" value while production runs with it on.
  - Plan guards that check action types but not the attributes that matter.
- Repo rules: those of the repo being reviewed. For `study-forge`, that means MUI, `httpsCallable` in components, state in providers, `as any` or `@ts-ignore`, and similar. For `sf-support`, read its own `CLAUDE.md` and `.claude/rules/`.
- Tests: new branches with no spec, or specs that only cover the happy path.

Do not report style preferences, formatting that Prettier handles, or speculative issues without a concrete trigger.

## 4. Cross-repo integration checks (SF ↔ SFS)

SF and SFS deploy separately but share one support pipeline. A change that is correct inside one repo can still break the other. The path runs:

1. SF web `submitSupportCommand` (`web/src/pages/SupportPage/supportFirestore.ts`) writes `supportCommands/{commandId}` in Firestore.
2. SF functions (`functions/src/triggers/support-cdc.ts`) map camelCase to snake_case and publish `command.submitted`.
3. SFS `/pubsub/push` (`app/support_bus/consumer.py`) runs `worker.handle_command`, which writes Postgres (`postgres_copy.py`).
4. SFS CDC (`cdc.py`, `ticket_publish.py`, `events.py`) publishes `ticket.created`, `ticket.updated` and `ask.completed` to the `support-events` topic.
5. SF functions `supportTicketLeanProject` and `supportLeanProject` project those events into Firestore `supportTickets`, and SF web listens to them.

Run these checks whenever either diff touches this path, even if only one repo changed. In that case, read the matching code in the other repo.

- Contract drift: command types, payload keys (`ticketId`, `body`), event fields (`status`, `closed_at`, `write_id`, `messages`), Firestore field names and enum values (status, category, author type). `grep` every added, renamed or removed field in both repos. A field that only one side writes or reads is a finding.
- Silent drops: SFS acknowledges a command (204) but rejects it (closed ticket, wrong owner, bad ID) while SF still shows it as pending or sent. Check that the user gets feedback and keeps what they typed.
- Ack and retry: SFS returning 500 makes Pub/Sub redeliver the command. Check that handlers are idempotent (generated IDs, duplicate inserts, repeated LLM calls) and that a permanent error cannot loop forever. A 204 means the command is gone for good.
- Ordering: events can arrive late, twice or out of order. Check the SF projection guards (`write_id`, status guards) against every state SFS can produce, including any transition back, such as a reopen.
- Deploy order: the repos ship independently. The change must work with old SF and new SFS, and with new SF and old SFS. If it can't, the comment must state the required deploy order.
- Tests on both sides: a contract change needs a spec in SF (for example `support-cdc.spec.ts`) and in SFS (for example `tests/test_ticket_cdc.py`), or one test that covers the whole path.

Anchor a cross-repo finding at the code that has to change, put it in that repo's section, and name the file on the other side in the problem paragraph.

## 5. Verify every candidate

Before reporting, re-read the exact lines and confirm:

1. The code path is reachable, and you can name an input or state that triggers it.
2. Nothing already guards it: a caller check, a type, or a qualifier in the text (for example, docs that say "when available" are not a broken reference).
3. The line number points at the code that causes the problem.

Drop any candidate that fails a check. If you are unsure, say so in the problem paragraph instead of inflating the severity.

## 6. Severity

| Label | Use for |
|-------|---------|
| `Potential Issue \| Critical` | Data loss, security, auth bypass, charging users wrongly at scale |
| `Potential Issue \| Major` | A regression or bug that users will hit on a normal path, or a change that breaks a deploy, migration or rollback on its first run |
| `Potential Issue \| Minor` | An edge case, degraded UX, or a misleading message |
| `Refactor Suggestion` | The design will cause bugs later (wrong layer, hard-coded caller-specific behavior) |
| `Nitpick` | Small and safe to ignore |

## 7. Output format

Group findings by repo (SF first, then SFS), then sort by file and line. Merge two findings into one comment when they have the same root cause and the same fix location. Use this exact shape for each finding:

```markdown
### [file-name.ts:START-END](relative/path/to/file-name.ts#LSTART-LEND)

**Potential Issue | Major**

**<Imperative title stating the fix, ending with a period.>**

<Problem paragraph: what the changed code does now, the concrete trigger, and the
consequence. Mention the previous behavior if this is a regression. Reference
identifiers in backticks. 2–4 sentences.>

<Fix paragraph: imperative and specific — what to catch, guard, move, or cap,
and what to keep unchanged (for example "keep successful summaries unchanged
and preserve cancellation errors"). 1–3 sentences.>

---
```

Rules:

- Make the title an instruction (for example "Preserve tool outcomes when the summary request fails."), not a description of the bug.
- Write links as markdown with `#L` anchors, relative to `study-forge/` (the editor's workspace root): SF files as `web/...` or `functions/...`, SFS files as `../sf-support/app/...`. Do not put file references in backticks.
- Add no headings, summary tables, or praise beyond the repo section labels and the comments themselves.
- End with one line giving the count by severity (for example "4 Major, 2 Minor"), any candidates you dropped and why (one short clause each), and an offer to fix a specific subset.
- If nothing survives verification, say so in one line and name what you checked in each repo and on the integration path.

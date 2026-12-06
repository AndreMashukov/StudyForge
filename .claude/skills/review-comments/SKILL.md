---
name: review-comments
description: Review the current changes (uncommitted diff, branch, or PR) and report each finding as an inline-style review comment — severity label, bold imperative title, problem paragraph, fix paragraph, anchored to a file:line link. Use when the user asks to review changes, review a diff/branch/PR, or wants review comments "in this format".
allowed-tools: Bash, Read, Grep, Glob
argument-hint: [path | branch | PR number]
---

# Review Comments

Review code and infrastructure changes (application code, Python, Terraform and deploy scripts) for real defects and report them as inline review comments, one per finding. This skill only reports. Do not edit files unless the user asks for fixes afterwards.

## 1. Pick the target

The workspace holds separate git repos (`study-forge/`, `sf-support/`, and `StudyForge-*` worktrees). Run git commands from inside the repo that owns the changes, not from the workspace root.

| Argument | Diff to review |
|----------|----------------|
| none, uncommitted changes exist | `git diff HEAD` plus untracked files (`git status --short`, read every `??` file) |
| none, clean tree on a feature branch | `git diff main...HEAD` |
| branch name | `git diff main...<branch>` |
| PR number | `gh pr diff <n>` (use `gh pr view <n>` for context) |
| path | the uncommitted diff limited to that path |

If the target is ambiguous, for example changes in more than one nested repo, review each repo separately and label the sections.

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

## 4. Verify every candidate

Before reporting, re-read the exact lines and confirm:

1. The code path is reachable, and you can name an input or state that triggers it.
2. Nothing already guards it: a caller check, a type, or a qualifier in the text (for example, docs that say "when available" are not a broken reference).
3. The line number points at the code that causes the problem.

Drop any candidate that fails a check. If you are unsure, say so in the problem paragraph instead of inflating the severity.

## 5. Severity

| Label | Use for |
|-------|---------|
| `Potential Issue \| Critical` | Data loss, security, auth bypass, charging users wrongly at scale |
| `Potential Issue \| Major` | A regression or bug that users will hit on a normal path, or a change that breaks a deploy, migration or rollback on its first run |
| `Potential Issue \| Minor` | An edge case, degraded UX, or a misleading message |
| `Refactor Suggestion` | The design will cause bugs later (wrong layer, hard-coded caller-specific behavior) |
| `Nitpick` | Small and safe to ignore |

## 6. Output format

Sort findings by file, then by line. Merge two findings into one comment when they have the same root cause and the same fix location. Use this exact shape for each finding:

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
- Use paths relative to the reviewed repo's root, as markdown links with `#L` anchors. Do not put file references in backticks.
- Add no headings, summary tables, or praise beyond the comments themselves.
- End with one line giving the count by severity (for example "4 Major, 2 Minor"), any candidates you dropped and why (one short clause each), and an offer to fix a specific subset.
- If nothing survives verification, say so in one line and name what you checked.

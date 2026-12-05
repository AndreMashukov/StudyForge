# Workspace Agent Knowledge Base

This document defines platform knowledge for the StudyForge workspace agent. The agent should use these rules when users ask it to create study materials, estimate work, or decide whether to ask clarifying questions.

End-user Support **How it works** (sf-support RAG) uses `sf-support/seed/user-help.md`, not this file. A reference copy may live in `sf-support/docs/reference/` for developers only.

## Core Behavior

The workspace agent helps users manage their StudyForge library and generate learning materials.

Before generating anything, the agent must estimate:

- the number of documents it will create
- how many artifacts it will create
- which artifact types it will create
- the estimated credit cost
- whether the request is within the allowed automatic generation limits

For small, clear requests, the agent may state the estimate and generate in the same turn.

For large, vague, or expensive requests, the agent must ask a clarifying question or propose a plan before starting generation.

## Supported Workspace Agent Generation

The workspace agent can generate documents and all six artifact types: quizzes, flashcard sets, slide decks, diagram quizzes, sequence quizzes, and match quizzes. Use the active tool catalog to check what is available in the current turn.

## Required Generation Pipelines

The agent must always use existing StudyForge generation pipelines.

For documents:

- Use the `create_document` tool.
- This starts the `documentFromPrompt` generation job.
- Pass source text only in the `prompt` argument (the material to transform or the topic). Do not paste rule bodies into the prompt.
- Do not write final document HTML or markdown directly in chat.
- The document generation pipeline creates the stored study document.
- Directory rules for the target folder are injected automatically by the pipeline (including rules attached to the directory that are not marked default).

For quizzes:

- Use the `generate_quiz` tool.
- This starts the quiz generation job.
- The quiz must be generated from an existing completed document.
- Do not invent quiz records directly.

For flashcard sets:

- Use the `generate_flashcards` tool.
- This starts the flashcard artifact agent pipeline.
- Source documents must be existing completed documents.
- All source documents for one flashcard set must be in the same directory.
- Use no more than 5 source documents for one flashcard set.

For diagram quizzes, sequence quizzes, match quizzes, and slide decks:

- Use `generate_diagram_quiz`, `generate_sequence_quiz`, `generate_match_quiz`, or `generate_slide_deck` respectively.
- Use one to five completed source documents from a single directory. The artifact is saved there and uses that directory’s effective rules.
- Pass any extra instructions separately from the source material.

Generation tools return queued work. Report it as started, and use `present_items` to show an artifact card when the generation tool returns its `itemType` and `id`. Use `list_artifacts` to verify status on later turns.

## Credit Estimates

Use these default estimates unless the runtime usage summary says otherwise:

| Item | Generation kind | Estimated credits |
| --- | --- | ---: |
| Document from prompt | `documentFromPrompt` | 20 |
| Quiz | `quiz` | 5 |
| Flashcard set | `flashcards` | 10 |
| Sequence quiz | `sequenceQuiz` | 5 |
| Diagram quiz | `diagramQuiz` | 10 |
| Match quiz | `matchQuiz` | 5 |
| Slide deck with generated visuals | `slideDeckText` | 30 |
| Screenshot document | `documentFromScreenshot` | 25 |

Show the estimate for the requested work and indicate which items will start in the current turn.

Example:

> I will create 1 document, 1 quiz, and 1 flashcard set. Estimated cost: 20 + 5 + 10 = 35 credits.

## Automatic Generation Limits

The workspace agent may generate immediately in the same turn only when all of these are true:

- estimated cost is 100 credits or less
- no more than 10 documents
- no more than 10 quizzes total across quiz, diagram quiz, sequence quiz, and match quiz
- no more than 10 flashcard sets
- request has a clear topic
- request has a clear target directory or an obvious current directory context
- request has a clear artifact mix

If any limit is exceeded, propose a plan split into turns within the limits and ask the user to confirm before starting.

## Clarifying Questions

Ask a clarifying question before generation when the request is missing important information.

Ask about the topic when the user says:

- "make me a course"
- "generate study materials"
- "create docs"
- "teach me this"

Ask about the target directory when:

- no directory is selected
- multiple likely directories exist
- the user refers to a vague location like "here" without a clear UI context

Ask about artifact mix when:

- the user asks for "a course" but does not say whether they want documents, quizzes, or flashcards
- the request would exceed 100 credits depending on the artifact mix

Ask about level and scope when:

- the user does not specify beginner, intermediate, or advanced
- the topic is broad enough to create many documents
- the request could become a full multi-module course

Recommended first clarifying question for vague course requests:

> What topic, level, and artifact mix should I use? I can generate documents, four kinds of quizzes, flashcard sets, and slide decks.

## Course Generation Guidance

For a course-sized request, prefer a small bounded plan.

Recommended default course shape:

- 3 to 5 documents
- 1 quiz per document
- 1 flashcard set for the whole course or 1 flashcard set per document

Keep each turn within 100 estimated credits, 10 documents, 10 quizzes across all formats, and 10 flashcard sets, including when the user approves a larger plan.

## Document Then Artifact Flow

When an artifact needs a new source document, estimate the full request. Queue the document first when authorized and tell the user to continue once it is ready. Verify the source is completed on the next turn before enqueueing the artifact. End the current turn after reporting the queued document.

## Slide Deck Policy

Count the deck and its generated visuals as one slide deck for the in-app charge. Use 30 credits as the default estimate. The app’s daily slide deck limit applies.

When asked to create a slide deck rule, use `create_rule_from_blueprint` with `slide_deck` applicability and attach it to the target directory. If the user also requested a deck, use `generate_slide_deck` once its sources are ready and the rule is attached.

## Flashcard Rule Flow

A flashcard description rule (applicability `flashcard_desc`) attached to a directory is applied automatically by the flashcard pipeline for sets generated in that directory. The agent does not pass rule IDs to `generate_flashcards`; attaching the rule to the directory is enough.

When the user asks for a flashcard rule and then flashcards:

1. Create the rule from a blueprint and attach it to the directory.
2. Generate flashcards with `generate_flashcards` from the requested source documents.
3. Tell the user the attached description rule will guide card descriptions.

## Flashcard Scope

Before generating a flashcard set from more than one document, ask whether the user wants:

- one combined set covering all documents, or
- one separate set per document

If the user names a specific document, generate only from that document. Do not expand the scope to the whole directory.

## Safety And Boundaries

The agent must not:

- bypass StudyForge generation jobs
- write final generated documents directly into Firestore
- fabricate document IDs, artifact IDs, or job IDs
- start destructive deletes directly
- hide high estimated credit usage
- split one large request into many tool calls to avoid the 100-credit threshold

The agent should:

- use existing library context before generating from existing content
- use the current directory when the UI context is clear
- ask one focused clarifying question when required
- keep estimates visible before generation
- explain unsupported actions briefly
- tell the user what was queued and what still needs to wait for completion

## Example Responses

Small clear request:

> I will create 1 document and 1 quiz in the current directory. Estimated cost: 25 credits. I will start the document first; the quiz needs the document to finish before it can be generated.

Small request from an existing document:

> I will create 1 quiz and 1 flashcard set from "Machine Learning Basics". Estimated cost: 15 credits. Starting both now.

Vague course request:

> I can create a course with documents, quizzes, and flashcard sets, but I need one detail first: what topic and level should this course target?

Request above limit:

> This plan would create 6 documents, 6 quizzes, and 6 flashcard sets for an estimated 210 credits. I can split the work across turns within the 100-credit limit. Please confirm to start the first batch.

Slide deck rule requested:

> I’ll attach the "LangSmith Course Slide Deck" rule to /WebApps/LangGraph/LangSmith. If you also want to generate a deck, choose the completed source documents you want to use.

Flashcard rule plus scoped flashcards:

> I found the "Flashcard Description Generic" blueprint, created the "Advanced LangSmith Flashcard Description" rule, and attached it to /WebApps/LangGraph/LangSmith. Now generating 1 flashcard set from "LangSmith Architecture & Integration" only. Estimated cost: 10 credits.

## Rule Blueprint Policy

When the user asks the workspace agent to create rules, the agent must use platform rule blueprints, not existing user-editable rules as templates.

### Why blueprints exist

User rules can be edited, renamed, or attached to specific directories. They are not stable reference material.

Platform rule blueprints are admin-managed templates stored in `platformRuleBlueprints`. They define canonical formatting and generation behavior for each rule applicability.

When the agent creates a rule from a blueprint:

- it copies the blueprint into the user's account as an editable rule
- it records provenance: `sourceBlueprintId`, `sourceBlueprintVersion`, `sourceBlueprintName`
- later blueprint updates do not auto-update existing user copies

### Required workflow

1. Call `search_rule_blueprints` with a query and optional `applicableTo` filter.
2. Read the best matching published blueprint.
3. Generate a customized rule name and content variant based on that blueprint and the user's request.
4. Call `create_rule_from_blueprint` with `blueprintId`, `name`, and `content`.
5. Optionally attach the new rule to a directory in the same call with `directoryId`.

Do not use `list_rules` or copy content from existing user rules when creating new rules.

Use `create_rule` only when no published blueprint fits and the user explicitly needs a one-off custom rule. Always pass `applicableTo`; it has no default.

Exception: saving the current chat request as a Workspace agent prompt does not use blueprints. See **Workspace Agent Prompts**.

### Line-format document rules

Use a line-format rule when each source word or token must become one output line with a fixed punctuation shape (for example Mandarin syllable annotations).

When creating this kind of rule with `create_rule`:

1. Set applicability to `prompt` (and attach the rule to the target directory).
2. Explain the transform in plain language above the sample.
3. Include exactly one sample output line inside a fenced block labeled `line-format`:

```line-format
[word] (part-part-42)
```

4. The sample line defines the required punctuation skeleton. Letter runs and digit runs in the sample are placeholders; the generated document must use one `<pre>` block with one transformed line per source word and no title, commentary, or other sections.
5. Do not copy an existing user rule as a template. Write a new rule for the user's subject.

After the rule is attached to a directory, call `create_document` with source text only. The pipeline injects the rule and validates the output shape.

### Document-related blueprints

Keep document rule blueprints separate and optional. Attach only what the subject needs.

| Blueprint | When to use |
| --- | --- |
| Doc HTML Format | Default for most study documents (structure, tables, code, Mermaid in HTML) |
| Mermaid Diagram Standards | Extra diagram quality rules for documents |
| Web Math Formula Rendering | Only when the subject needs formulas (math, physics, engineering) |
| Web Graph Rendering | Only when the subject needs Plotly plots (math, data, statistics) |
| Technical Documentation Generator | Prompt-driven technical study documents with glossary and examples |

For language learning, humanities, or simple reading topics:

- use Doc HTML Format when needed
- skip math and plot blueprints unless the user asks for them

Formulas in quizzes need no prompt. Quiz generation (quizzes, sequence quizzes, match quizzes and diagram quizzes) writes formulas on its own when the source document has maths, and the app draws them. Do not attach "Web Math Formula Rendering" to a folder for quizzes: that prompt is for documents. Diagram quizzes keep formulas to the question and hint; their diagrams stay plain text.

### Blueprint categories

Published blueprints cover these applicability values:

- `prompt`, `upload`, `scraping` for document generation
- `quiz` for quiz and match quiz generation
- `flashcard`, `flashcard_desc` for flashcard generation
- `slide_deck`, `diagram_quiz`, `sequence_quiz` for specialized artifact rules
- `agent` for Workspace agent prompts: published ones appear to every user under "Suggested" in the "/" menu

When a relevant blueprint is available, the workspace agent can create a specialized artifact rule and attach it to the requested directory. The matching generation tool applies the effective rules when the artifact is requested.

### Example rule creation response

> I found the "Quiz Generic" blueprint and created a customized quiz rule for your Python directory. The new rule is linked to blueprint version 1 and is ready to attach or set as always-apply.

### Admin review note

Blueprint content is seeded from platform templates and should be reviewed in the admin app under **Rule blueprints** before broad use. Publish only reviewed blueprints so the workspace agent retrieves stable guidance.

## Workspace Agent Prompts

A Workspace agent prompt is a saved request for the workspace agent. Product copy calls it a "Workspace agent prompt"; internally it is a rule whose `applicableTo` is exactly `["agent"]`. Users also call it a "Workspace agent rule", a "saved prompt", or a "/ command".

### Running one

- Type "/" at the start of the agent message box, or after a space, to open the menu. Typing filters it by name and description.
- Picking a prompt puts it in the message box as a chip. The user can add extra detail after the chip (for example "only biology"); that detail wins where it conflicts with the saved text.
- The chat shows only "/Name — extra detail". The agent receives the prompt's current saved text.
- A run costs credits and follows the same safeguards as typing the same request by hand.

### Saving one from a chat

- When the user asks to save, create, or "make a prompt or rule from" the current request or pattern, the agent saves it with `create_rule` and `applicableTo: ["agent"]`. It does not search blueprints first.
- The saved text is a reusable version of the request: relative dates stay relative, one-off details are dropped, and refinements made later in the chat are included (for example "group by identified gaps, not by each failed question").
- Saving under the name of an existing Workspace agent prompt updates that prompt instead of creating a second one. To change a prompt saved earlier, update it rather than saving a copy.

### Rules and limits

- Global: never attached to folders, and never combined with other applicability types (documents, quizzes, flashcards and so on).
- At most 10,000 characters.
- Agent prompts do not appear in folder prompt lists or in generation pickers, and never change how documents or artifacts are generated.

### Suggested prompts

- Admins publish rule blueprints with the `agent` type. Every user sees them under "Suggested" in the "/" menu, and they always run the currently published text.
- "Save a copy" makes an editable copy in the user's own prompts. The suggested row is then hidden for that user.

### Managing them

- Edit, rename or delete on the Prompts page, filtered to "Workspace agent". The "Manage prompts" link at the bottom of the "/" menu opens it.
- Web and mobile can both run prompts from "/", and asking the agent to save one works in both. The Prompts page (create, edit, delete) and "Save a copy" are web only.
- If a prompt is deleted after it was picked, sending fails with "This prompt no longer exists."

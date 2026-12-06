# ADR 022: Generation settings live in code

## Status

Accepted (2026-12-06).

## Context

Every LLM call gets a token budget, temperature, sampling values and a reasoning switch. Until now an admin screen ("Generation settings") could override them. The values were layered: global defaults, 5 generation profiles and 14 generation steps, each with a code seed, and an optional stored document `adminSettings/llmGeneration` on top.

The screen was never used, and it had real problems:

- **Saving pins every value.** One save stored all 14 steps with their current values. Stored values beat the code seeds, so later changes to a seed silently stopped taking effect. A migration was already needed once to undo this for the screenshot steps.
- **Many fields did nothing.** Top K and Thinking budget are honoured only by Gemini, and the seeded text model is MiniMax. The global maximum tokens and temperature were shadowed by every profile and step seed. Profiles could not be edited from the screen at all. Saving a step dropped its Top K and Top P. The timeout was ignored on Gemini.
- **A read on every call.** The stored document was read from Firestore on every LLM call, twice on the external-provider path, with no cache.
- **The values tune prompts.** A step's budget and temperature are chosen together with the prompt it serves. Changing one without a code review and a deploy of the other is a way to break generation.

Model choice per feature is a different thing. It lives in **LLM setups** and is switched at runtime on purpose.

## Decision

1. **Code is the only source of generation settings.** Global defaults, profile seeds and step seeds live in `libs/shared-types` (`DEFAULT_LLM_GENERATION_SETTINGS`, `DEFAULT_LLM_GENERATION_PROFILES`, `DEFAULT_LLM_GENERATION_FLOWS`). A step resolves to its seed, a call with only a profile to the profile's seed, anything else to the global defaults. Values a call site sets itself still win.
2. **Nothing is read at runtime.** `applyLlmGenerationDefaults` is a pure, synchronous function.
3. **The admin screen, its API route and the stored document are removed.** The release deletes `adminSettings/llmGeneration` after the new functions are live (`scripts/migrations/delete-llm-generation-settings.ts`). Run as a dry run it reports every stored value next to the code default it sat on, so tuning worth keeping can be moved into the seeds first.
4. **LLM setups are unchanged.** They stay the runtime switch for which model serves which generation kind.

## Considered Options

- **Keep the screen read-only.** It would show the effective values per step, but the same list is one file in the repository, and a page that is never opened still has to be maintained. Rejected.
- **Keep it editable and fix it.** Saves would store only the fields that changed, each step would show its code default with a Reset, fields the current model ignores would be hidden, and the read would be cached. It is the most work, for a screen nobody uses, and it keeps the risk of tuning a budget apart from its prompt. Rejected.
- **Move the settings to a per-step field on the LLM setup.** It would put sampling next to the model, which is where it really depends. But it makes every setup carry 14 steps. Not needed today. Rejected for now.

## Consequences

- Changing a budget or temperature is a reviewed commit, deployed with the prompt it tunes.
- A saved value can no longer hide a code change.
- LLM calls no longer wait on a settings read.
- Tuning without a deploy is no longer possible. The lever for an incident is the model in the LLM setup.
- Values saved through the old screen were lost with the document. The release report showed one that differed from the code: the provider request timeout, saved at 540 s against a 120 s default. It is now the code default, so production behaviour is unchanged. Every step and profile value already matched the code.

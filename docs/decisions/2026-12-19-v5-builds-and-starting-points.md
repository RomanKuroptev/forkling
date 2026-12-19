# v5: an Opus plan and review for every build, Sonnet sessions, no fixed starting points, no meme offer

**Date:** 2026-12-19 (Roman)
**Status:** decided, built behind `v5.on` (draft PR). Not deployed: Merge's server keeps its engine until Roman's go after a real test run.

## Decision

1. **Every project gets the Opus plan and review**, not only the big work or a trial's project. The plan is bought whenever the session itself can start (300 points in hand), not only with 600.
2. **Build sessions run on Sonnet 5.5 by default** (`builderModel`). `'claude-haiku-5-5'` in `mind/config.json` switches back.
3. **No fixed starting points under v5.** No front pages are read in the morning, no starting points or doors are offered, and the plan is not required to start a trip from one. Merge chooses where each trip starts: a search, a page it was shown, a souvenir or a topic.
4. **No meme offer under v5.** The plan prompt no longer says that a sketch can be a meme or lists the meme formats Merge read. A sketch may still be a meme. The tinker prompt keeps its list of kinds.

Roman's words: "Drop the starting point and make merge decide its own starting point. Regarding the build sessions, i think opusplan was recommened earlier and it is the right way". He then chose "Opus plan + review for every project" and "stop offering memes".

## Why

The live check of 19 December (engine v0.20.0, day 3 of v5) showed these:

- Merge made 11 sketches, mostly memes and esolang rent jokes.
- Its 8 build sessions ran on Haiku and cost $0.002 to $0.023 each.
- No plan or review call ever ran. The plan needed 600 points in hand (300 for the session and 300 for the plan's limit), and no project was the big work or a trial.
- Opus ran only for the scout calls.

See [`docs/review/points-probe-2026-12/`](../review/points-probe-2026-12/) on the probe branch.

The plan probe (300 plans with real models) showed what caused them:

- **The morning's starting points steered the plans.** About half of them came from esolangs, Imgflip, Lemmy memes and dwitter. With no starting points and no meme offer, sketches after a build fell from 94% to 47% of plans, and searches appeared.
- **Prices did not move behaviour.** Setting every price to 1 changed almost nothing. That is why this changes what is offered, not the points.

The session probe compared three set-ups on a fresh project. Haiku sessions cost $0.001 to $0.007. Sonnet sessions cost $0.006 to $0.046. An Opus plan, Sonnet sessions and an Opus review cost $0.06 to $0.16, and that review found real fixes.

## Consequences

- **Code** (all behind `v5.on`; with it off nothing changes):
  - `apps/mind/src/builds/session-job.ts`: every project matters (`mattersProject` is gone). The plan runs when the session can start (300 points).
  - What the plan cost comes off the points the session may use, and off its start minimum. So a session that could start before its plan still starts after it.
  - `packages/schema/src/config.ts`: `builderModel` defaults to Sonnet. A world that sets nothing gets Sonnet when it is on v5. The key is read only under v5.
  - `apps/mind/src/tick/wander.ts`: no front pages in the morning.
  - `tick/create.ts`: no starting points are loaded, not even ones kept from before the switch.
  - `prompts/system.ts`: a v5 wander line without starting points.
  - `prompts/user.ts` (`ownStarts`): no `<sketches>` meme block, and no "(read lately)" sentence about starting points.
  - The rule that a trip each day starts from a starting point (`withPoints` in `tick/plan.ts`) is not changed. It finds none, so it asks for nothing.
- **Prompt text** changed under v5:
  - the wander line of the system prompt: goldens `v5-system.txt` and `v5-wander-search.txt`.
  - the "Reading" limit line, when there are pages read lately.
  - The v5-off goldens are unchanged.
- **Cost:**
  - A build session goes from about $0.01 (Haiku) to about $0.03 (Sonnet).
  - A project's first session now has an Opus plan (up to $0.30, $0.05 to $0.10 seen).
  - Every session that changes files now has an Opus review (up to $0.30).
  - All of it is charged in points, so the daily allowance still bounds it.
- **Still open:**
  - The probe variants S, P, K and T: decide on Sonnet, the propose wording, keeping a planned proposal, and sketches tied to the story. Roman picks after their report.
  - Whether a session prompt that prices each $0.001 makes the builder stop early.
- **`decided.md`:** 1.3 and 8.6 are amended, and item 53 records this.
- **To turn one back:**
  - (1) is `const matters = v5` in `session-job.ts`.
  - (2) is one line in a world's `mind/config.json`: `"builderModel": "claude-haiku-5-5"`.
  - (3) and (4) are the `v5.on` checks in `wander.ts`, `create.ts` and `think.ts` (`ownStarts`).

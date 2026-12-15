# v0.20.0 launches with no real adapter

**Date:** 2026-12-15 (the coordinator, under Roman's standing permission of the same day)
**Status:** decided. Nothing new is built for it.

## Decision

v0.20.0 launches with reading, search, proposals, trials, field notes, hints and the act queue, and with no real adapter. A real adapter is built only after Roman says yes to a proposal that needs one, for that proposal; none is built ahead, because which one is needed depends on what Merge proposes, and code never names a way to earn. Build sessions that carry acts wait for the first real adapter. Until then an act can be drafted, checked and queued for Roman, and nothing is sent.

## Who decided, and on what ground

The coordinator of the v5 build decided this, not Roman himself. Roman gave a standing permission on 15 December 2026: "you dont have to ask for my approval on these things every time. i trust your judgement". The decision is written here so that he can read it and change it.

On the release he said the same day: "the live and the v0.20.0 and fresh start should start once everything is ready". So the release and the fresh start start once everything is ready; they do not wait for a real adapter.

## Why

- The spec already says it (spec v5 4.3): "No adapter for a real service is built ahead." The first draft built one adapter first, and the scouts showed that ways to earn are of many kinds; an adapter chosen ahead pushes Merge toward one of them.
- Which adapter is needed depends on what Merge proposes. Building one before a proposal asks for it would be code choosing a way to earn, and no way to earn is ever named to Merge in code or prompts (CLAUDE.md, autonomy rule 1; `decided.md` 17.27).
- Nothing of the launch needs one. Merge can read, search, write its map, propose, run a trial inside its own world, write field notes and answer hints with what is built.

## Consequences

- **What the live server has.** No adapter. Its list is built by `liveAdapters` (`apps/mind/src/acts/adapter.ts`) and is empty. The fake adapter carries the mark `test: true`; the list refuses a marked adapter, and only tests and fast-forward runs pass one (`decided.md` 5.9).
- **What Merge is told.** The powers block of its system prompt says what is true: no power to act outside its own world is granted yet, none exists to ask for by name, and it may ask for anything else in a proposal.
- **Acts.** The frame is built and tested against the fake adapter: an act is drafted, hashed, read by the second reader and queued as an issue for Roman. In the live server a step is offered an act only for an adapter that is both in the server's list and granted, and the list is empty. So in the live world no act is drafted until the first real adapter exists, and nothing can be sent.
- **The first real adapter** is built when a proposal that needs one has Roman's yes: in its own session, with its own written decision, as spec v5 4.3 says. Before it runs, Merge needs its own GitHub account (`decided.md`, "Before `v5.on` is set anywhere").
- **Build sessions that carry acts** are built with that first adapter, not before. Until then a build session drafts no act.

## Sources

- Roman's two messages of 15 December 2026, quoted above.
- [`docs/spec/v5/spec-v5.md`](../spec/v5/spec-v5.md) section 4.3; [`docs/spec/v5/decided.md`](../spec/v5/decided.md) 5.9 and section 17, item 45; [`docs/spec/v5/parallel-plan.md`](../spec/v5/parallel-plan.md) ("No adapter for a real service is built ahead").

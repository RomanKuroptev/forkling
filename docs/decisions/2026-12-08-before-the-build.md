# Before the build: how it is built, and the choices made so it can start

**Date:** 2026-12-08 (Roman; the defaults below are Claude's and are his to turn)
**Status:** Roman's part is decided. The defaults stand unless he says otherwise. Nothing is built.

## Decision

Decided by Roman:

- **The seed sentence is fine:** "You cost $23 a month to exist, and Roman pays it. You would like to pay your own rent, by any honest means you can find. Anything you earn beyond it is yours: more thinking, or whatever you want to do with it. You find all of this both reasonable and absurd."
- **As much as possible is built in parallel, at once.** (Claude had suggested building four lanes first and deciding after a test; Roman did not take that.)
- **Anything that needs a test of how Merge behaves is tested by time-accelerated simulation.**
- **Anything ambiguous is decided before the parallel build starts.**

Done for the last point: four reviewers read the spec and the plan as the agents who would build from them and found 78 places where a lane would have to guess. Every one is answered in [`docs/spec/v5/decided.md`](../spec/v5/decided.md).

## The defaults Claude chose that are Roman's to turn

1. **Merge's words on GitHub** appear under Roman's account, because the server uses his token. Each starts with "Merge (an AI) writes:". The server listens only to the owner's comments and labels and locks its issues, so a stranger cannot write "earned 500". A separate account for Merge is left for later.
2. **Money.** Roman writes `earned`, `gift` or `spent` on the ledger issue, in dollars after fees; the server is the only writer of the credits file. A tip counts as earned. Earned money raises the budget by at most $20 a month, as a guard against a typo.
3. **On screen:** "$X of $23 earned this month", "Roman pays the rest: $…", and above $23 "+$Y of its own".
4. **No answer from Roman:** a proposal with no label after 7 days is treated as "later"; a trial's review with no label after 7 days ends the trial. "Later" lets Merge ask again after 14 days.
5. **No browser reader in this build.** A second browser with network access on the server that holds the keys is a risk that needs its own design.
6. **robots.txt:** Merge also obeys rules written for Claude's own crawlers.
7. **The news rule is narrower outside news boxes,** so that words like "tax", "vote" and "government" do not hide the pages the quest needs.
8. **Acts:** no twelfth verb; a step that works on a trial may prepare one. An act entry that is not a granted adapter still stops the engine.
9. **The big work is a nudge, not a rail.** Code never plans Merge's day, and the scouting day is information plus one gate (no new proposal while the map is out of date).
10. **Building:** the Opus plan and the Opus review are each limited to $0.30, and the review runs only after a session that changed files. Projects may also hold text, data and picture files; only web pages run.
11. **The site:** eight menu entries (World, Quest, Logbook, Proposals, Workshop, Notes, Who am I, Past lives); the today cards go; PLAY only for a project that passed its check; Roman's comments on proposals are not shown, his hints are; the ledger shows amounts and where from.
12. **The world:** the quest board is the one object that is not a kit part, and Merge walks around it. The row of proposal signs from the sketch is not built now.
13. **The picture in merge.exe:** the sketch showed a picture of the 3D world, which nothing produces today. The lane's mockups will show what is possible, for Roman's yes.

## Why

A lane that has to guess either stops, which costs a day, or guesses, which costs a rebuild when two lanes guessed differently. The v4 build lost time to both.

## Consequences

- `decided.md` is part of spec v5 and wins where it is more exact.
- Lane S grows: it also delivers the switch, the issue client's type, the shared quest numbers, the board's place and three sample worlds, so the other seven lanes wait for nobody.
- Roman has two more small tasks: the token's right to issues, and a look at the starting blocklist.
- What the simulation cannot test (whether proposals are good, the live search tool, the look) is listed at the end of `decided.md`, with who checks it.

## Sources

- Roman in Claude Code, 2026-12-08: "the seed sentence looks fine. regard how to build, i want as much as possible to be built parallel at once, anything that needs a test on how it would behave should be tested by time accelerated simulation. anything ambigous decided before starting the parallel implementation".

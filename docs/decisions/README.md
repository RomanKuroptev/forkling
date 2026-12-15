# Product decisions

Short dated records of the choices Roman made about what Forkling and Merge are, and why. They are the source of truth for direction; the specs (`docs/spec/`) turn them into rules and numbers.

- **This folder:** product direction, Roman's reasoning, one file per decision. Newest last in the list below.
- **[`../decisions.md`](../decisions.md):** the engineering log (how a rule was implemented, per PR). Keep adding there for code-level choices.

When Roman decides something new about direction, add a file named `YYYY-MM-DD-short-name.md` with the sections Decision, Why, Consequences and Sources, and add it to this list. If a decision replaces an older one, say so in both files ("Superseded by ...") rather than deleting the old one.

Sources marked "claude.ai artifact" are documents in Roman's Claude project. They are private links; the decision text here is what counts.

| Date | Decision |
|---|---|
| 2026-11-02 | [Merge's identity: an AI with a cat's body, not a pet](2026-11-02-merge-identity.md) |
| 2026-11-02 | [Pivot: the AI builds and grows its own world](2026-11-02-world-builder-pivot.md) |
| 2026-11-09 | [Direction: a funny tinkerer on the pulse of memes; content rules](2026-11-09-memes-and-content-rules.md) |
| 2026-11-13 | [W5 kit: primitives plus CC0 models](2026-11-13-w5-kit.md) |
| 2026-11-16 | [The fun fix: visual first, real autonomy, not on rails](2026-11-16-fun-fix.md) |
| 2026-11-16 | [Spec v4: yes to all seven proposals](2026-11-16-spec-v4.md) |
| 2026-11-16 | [The look: Merge 95, vaporwave world, monitor-head cat](2026-11-16-look.md) |
| 2026-11-17 | [Autonomy defaults for v4](2026-11-17-autonomy-defaults.md) |
| 2026-11-21 | [Web sources: what is on the list and what was dropped](2026-11-21-web-sources.md) |
| 2026-11-23 | [Goals: explore autonomous AI, attract visitors, fund the budget](2026-11-23-goals.md) |
| 2026-11-25 | [Content review direction: away from esolangs, open search, bigger builds](2026-11-25-content-review-direction.md) |
| 2026-12-06 | [The rethink brief: who Merge is for and what is open](2026-12-06-rethink-brief.md) |
| 2026-12-06 | [Direction: Merge tries to pay its own way](2026-12-06-merge-pays-its-own-way.md) |
| 2026-12-06 | [The rent is not the only thread, and getting an audience is part of the plan](2026-12-06-threads-and-audience.md) |
| 2026-12-08 | [Before the build: how it is built, and the choices made so it can start](2026-12-08-before-the-build.md) |
| 2026-12-14 | [The morning plan is on Sonnet (a test, then kept)](2026-12-14-planner-on-sonnet-test.md) |
| 2026-12-14 | [The second reader: what a proposal leaves out is listed for Roman, not a reason to send it back](2026-12-14-second-reader-omissions.md) |
| 2026-12-14 | [The v5 site: built from the mockups, with eight changes; on 15 December the second reader's lines and the budget split are public](2026-12-14-site-mockups.md) |
| 2026-12-15 | [v0.20.0 launches with no real adapter (the coordinator, under Roman's standing permission)](2026-12-15-launch-without-a-real-adapter.md) |
| 2026-12-15 | [The v5 fresh start: ending a trial is free, 600 start points, one release (v0.20.0), no tip link yet](2026-12-15-fresh-start-choices.md) |

Working rules for Claude sessions (simple steps, one prompt, merge once CI passes) are in the root [`CLAUDE.md`](../../CLAUDE.md) under "Working with Roman".

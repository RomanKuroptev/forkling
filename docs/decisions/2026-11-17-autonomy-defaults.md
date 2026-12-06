# Autonomy defaults for v4

**Date:** 2026-11-17 (Roman: "yes to all")
**Status:** accepted

## Decision

- **Prompt changes** merge without Roman if they pass the written checks and a reviewer agent.
- **Look changes** merge if the reviewer finds the screenshots close to the mockups.
- **New web hosts** are added automatically if robots.txt allows and the source trial passes. **Never Reddit or Know Your Meme.**
- **Seed sentence:** "You like projects that are a bit too big for you, and you would rather fail at something interesting than finish something dull."
- **Merge's first tool** is its own first read-only tool request (it turned out to be the "tiny label plate", built in v0.19.3).
- **Points per day** come from a formula clamped to **200 to 400**.

## Why

Roman wants minimal dependence on himself: work should keep moving while he is away, with checks and reviewers instead of manual approval. Letting Merge pick its first tool keeps the tool list Merge's, not Roman's.

## Consequences

- Seed changes (`self/seed.md`) still need Roman's review.
- The automatic host rule is narrowed by the [2026-11-25 content review](2026-11-25-content-review-direction.md): stop growing the allowlist, move to open search with a blocklist.

## Sources

- Roman's answer in the Claude project, 2026-11-17.
- Engineering log entries for 2026-11-17 in [`../decisions.md`](../decisions.md).

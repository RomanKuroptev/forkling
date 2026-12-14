# The second reader: what a proposal leaves out is listed for Roman, not a reason to send it back

**Date:** 2026-12-14 (Roman)
**Status:** decided. Built behind `v5.on`.

## Decision

A proposal whose main claim is word for word on its freshly read page, and is supported by that page, reaches Roman. What the proposal leaves out is listed at the top of what he reads.

## Why

In the runs with real models the second reader sent proposals back because the page also spoke of card fees, a check of who is paid and bank payouts, and the proposal did not quote those. The claim itself was on the page and was true. Merge then spent its checks on a proposal that was honest but not complete, and Roman never saw it. Roman would rather read it, with the missing parts in front of him, and decide himself.

## Consequences

- **The question about the main claim** is only: does the page say this, and does anything on the page contradict it. "The page says more than the proposal quotes" no longer counts against the claim.
- **Omissions.** What the pages add that matters to Roman (costs, checks of who he is, limits, conditions) the second reader lists: at most 6 things, each at most 25 words. They never send a proposal back.
- **What still sends a proposal back:** the main claim's quote is not on its page (code's word-for-word check, unchanged); the page contradicts the claim; the second reader finds a statement in the proposal that a page contradicts; a rule closed for good is broken. Nothing that sent a proposal back before was weakened, other than "the page says more".
- **What Roman sees.** With omissions, his part of the issue starts with the line "The second reader passed this, and says it leaves out:" and the list, each line marked as the second reader's words, above the proposal's own text. With none, the issue is as before. What it says nobody says about his part (`romanPartMissing`) is the last line of the same block, marked "second reader, on your part:", and counts as one of the things Merge is told of (decided 17.43).
- **The second reader's words are data.** They are model text about web pages. On the issue they are in a fenced block, one thing on a line, cut short, so they can mention nobody, link nothing and add no heading. To Merge they come only inside a data block.
- **Merge is told,** so it can learn: the line after a proposal is sent says how many things the second reader said it leaves out, and for a day the things themselves are in a data block of its morning and decide calls.

## Sources

- Roman's decision of 14 December 2026, after the 3-day and 7-day runs with real models.
- The rule: [`docs/spec/v5/decided.md`](../spec/v5/decided.md) section 17, items 38 to 41. The code: `apps/mind/src/proposals/check.ts` (the prompt and the outcome), `queue.ts` (the issue), `returned.ts` (what Merge is told).

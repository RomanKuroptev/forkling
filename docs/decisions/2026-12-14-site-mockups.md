# The v5 site: built from the mockups, with eight changes

**Date:** 2026-12-14 (Roman), with his answers of 2026-12-15
**Status:** decided. Built behind `v5.on`, slice by slice ([lane D](../spec/v5/lanes/D.md)).

## Decision

Roman looked at the site mockups ([`docs/spec/v5/look/mockups/`](../spec/v5/look/mockups/), PR #510) and said yes to building from them, with these changes.

1. **The picture on the front page is the plain face at launch,** as in `front-day7`. A still of the 3D world replaces it later, when a build step can produce one. The code leaves one clear place for that (`frontPicture` in `apps/site/src/front5.ts`).
2. **The rent window and the logbook are clearly the biggest.** Proposals are a short strip: the newest two or three, one line each, linking on. Fewer windows of equal weight.
3. **A long stamp never sits on the title beside it.** "WAITING FOR ROMAN" overlapped the title in the mockup. The row wraps; a test checks it at phone width.
4. **The quest page is shorter.** The rent, the trials and the proposals stay. The map of ways and the hints with their answers each get a page of their own, linked from the quest page.
5. **Over the rent, say it plainly.** Not "Roman pays the rest: $0 +$8 of its own". The line is worded from what the money really does (below).
6. **Day 1 on a phone must not feel empty.** Who Merge is stands on the front page that day: Merge's own words if it has written any, else code's short explanation of what Merge is and what the page will show.
7. **A proposal's page shows what the second reader says it leaves out,** under code's line "The second reader passed this, and says it leaves out:", each thing with the same visual weight as the FOUND marks. Also what the second reader found contradicted, and why a proposal was sent back.
8. **The owner is "Roman", first name only, from one setting.** Never a surname anywhere on the site. Merge's own writing is shown as written.

## Why

The mockups showed the right things in the right look, but every window had the same weight, so the story (the rent, and what Merge says about its day) did not stand out. Day 1 was four nearly empty windows. The money line above the rent read like a sum to work out. The second reader's list of what a proposal leaves out is what Roman reads first on the issue (the decision of the same day), so a visitor should see it too.

## Consequences

- **The line over the rent.** From `decided.md` section 6: what Merge earns in a month covers the rent first; what is above $23 (after anything spent from it) is Merge's own and raises that month's model budget, by at most $20 a month until a written decision lifts that; a credit counts in the month it was booked. So the page says:
  - under the rent: "Roman pays the rest: $19.50."
  - exactly the rent, or the surplus was spent: "Rent covered this month."
  - over it: "Rent covered. $8 over, kept for more AI usage this month."
  - over it by more than a month may add: "Rent covered. $37 over; $20 of it is kept for more AI usage this month, the most allowed for now."
  "This month" is there because the surplus does not carry into the next month's budget.
- **Day 1.** The window "who is Merge?" is on the front page on day 1 and on any day before the first logbook entry. It shows `self/about.md` if Merge has written it, else `self/page.md`, else these lines of code's: "Merge is an AI. It plans its own days and gives a reason for each step." / "Running it costs $23 a month. Roman pays that for now, and Merge's task is to earn it by honest means it finds itself. It always says it is an AI." / "This is its first day, so there is little here yet. This page will show what it earned this month, what it is trying now, a logbook entry each night, and every proposal it sends to Roman with its facts checked against their pages."
- **The owner's name** is `ownerName` in the world's `forkling.json` (beside `tipUrl`, which Roman also sets): one word of letters, so a surname cannot be written there. Without it the name is "Roman", the name the engine's own lines already use (`questSummary`, the issues). The older pages that named Roman (`/requests/`) read the same setting. A test renders the sample worlds with an account name and a history that hold a surname and finds neither on the site, beyond the address GitHub Pages itself gives the site.
- **The second reader's words on a public page.** `decided.md` 10.9 said the second reader's remarks about tax and payment are not shown. Change 7 is later and shows the list of what a proposal leaves out, which may speak of fees and payouts. Roman settled it on 15 December (below).
- **What is missing is said.** No ledger file: "What it earned this month is not known yet: the ledger file is missing or does not read." No `dayOne`: "The day count has not started yet." No logbook entry: "The first entry is written tonight." A step with no plain line: "busy". A proposal with no check file: "No check is on file for this proposal yet, so nothing is known about its facts."
- **The headline's amount** is the rent the quest numbers are counted against (`RENT_USD`, the engine's one number for it). No file in a world holds the rent itself.

## Roman's answers of 15 December 2026

Two questions were left open by the build, and one set of changes waited for his word. He said yes to all three: "I approve the reader lines, agree with the changes and the split is fine to show on the ledger".

1. **The second reader's lines are public.** A proposal's page shows the second reader's list of what the proposal leaves out, and what it found contradicted. A line of the list that names the owner or mentions tax, a passport, an identity document or a bank account number is not shown; it is counted as "kept private" ("and 1 more, kept private"). What the second reader says about Roman's own part (`romanPartMissing`) is never shown, and neither are Roman's comments. This replaces the older rule of `decided.md` 10.9 ("The second reader's remarks about tax and payment are not shown"). The switch `OMISSIONS_PUBLIC` in `apps/site/src/proposals.ts` stays, set to shown, so the list can be closed again in one place.
2. **The changes put to him with the built pictures are agreed.** (His words name no list; the built pages and their pictures in [`docs/spec/v5/look/built/`](../spec/v5/look/built/) are what he was shown.)
3. **The ledger may show the budget split.** The page says what the most AI usage of the month is made of: the model cap Roman set, the gifts, what Merge earned over the rent, and the server's monthly price. Gifts stay one total a month, and the notes on the entries stay hidden.

**Why.** The list of what a proposal leaves out is what Roman reads first on the issue, and a visitor who sees only the facts that were found sees a kinder picture than Roman does. The lines that could say something about Roman himself are held back by code, not by trust in the second reader. The budget numbers are the project's own costs and say nothing private about him.

## Sources

- Roman's answer on the mockups of PR #510, 14 December 2026.
- [`docs/spec/v5/look/README.md`](../spec/v5/look/README.md) (the same decision beside the pictures); [`docs/spec/v5/look/built/`](../spec/v5/look/built/) (pictures of the built pages).
- [`docs/spec/v5/decided.md`](../spec/v5/decided.md) sections 6 and 10; [the second reader decision](2026-12-14-second-reader-omissions.md).

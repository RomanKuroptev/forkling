# The v5 fresh start: five choices made so it can be one command

**Date:** 2026-12-15 (the coordinator, under Roman's standing permission of that day; one of the five is Roman's own approval)
**Status:** decided. Roman can turn any of them; each says how.

## Decision

1. **Ending a trial early costs 0 points.** It cost the price of a proposal (160).
2. **The v5 start gives 600 start points.**
3. **Everything ships in v0.20.0.** There is no v0.19.5 first.
4. **The second reader's prompt wording of #599 is approved** (Roman).
5. **No tip link at launch.** `tipUrl` stays unset until Roman has a tip account.

## Why

1. A propose step on a running trial ends the trial. It makes no paid call and does not use the day's proposal slot, but it was priced as a proposal because every propose step was. A trial holds one of the two trial slots and its powers. A Merge that is short of points must still be able to leave a trial that is failing, or the slot stays taken for up to 30 days by something Merge itself has given up on.
2. The first build session on a project that matters (the big work, or a trial's project) is planned first, and the plan is only bought where the session can still start after it: the session's own 300 points in hand plus the most the plan call may cost, 600 in all (`session-job.ts`). With 300 a day, a Merge that starts at 0 could not begin its big work before day 2 or 3. The first fresh start gave 500 for the same reason, when a session needed 300 (Roman, 21 November).
3. `main` holds all of v5 behind `v5.on`, and the fixes to the live engine sit beside it. Cutting a release branch from v0.19.4 with only those fixes would be a second release to test and deploy for a Merge whose v4 life ends at the fresh start anyway. With `v5.on` off, v0.20.0 behaves as v0.19.4 plus those fixes.
4. Roman read the two changed lines of the second reader's prompt (what `omissions` is, what `romanPartMissing` is, "Do not repeat an omission here.") and approved them.
5. Roman has no tip account yet. A tip button that leads nowhere is worse than none.

## Consequences

- **Code:** a propose step whose target is one of Merge's proposals on trial (`trial`, `review` or `kept`) is priced at 0, in the plan check and when the step starts (`packages/sim/src/allowance.ts`, `mind-plan.ts`, `apps/mind/src/tick/plan.ts`). A new proposal and a revision cost what they did. No prompt text changed: the propose line never gave this price as a number, so Merge is not told that ending is free. It finds out when the step costs nothing. Telling it is a prompt change, and Roman's to make.
- **The fresh start:** `--start-points 600` in [`docs/ops/v5-fresh-start.md`](../ops/v5-fresh-start.md). With `--day-one` the points are for the first morning, so no daily grant lands on top of them.
- **The release:** one release, v0.20.0, cut and deployed before the fresh start. The question asked of Roman on 13 December (a v0.19.5 branch) is closed.
- **`decided.md` 17.43** no longer says the wording waits for Roman.
- **The site:** it shows a tip button only when `forkling.json` has `tipUrl` (`rentWindow` in `apps/site/src/front5.ts`; read on 15 December, not changed). `migrate-fresh --v5` writes `tipUrl` only when `--tip-url` is given. When Roman has an account: one line in Merge's `forkling.json`, `"tipUrl": "https://..."`, and a tip counts as earned when he books it on the ledger issue.
- **To turn one:** (1) and (2) are numbers in code and in the runbook; (3) is a choice until the tag is pushed; (5) is one line in Merge's repo.

## Sources

- Roman in Claude Code, 2026-12-15: "you dont have to ask for my approval on these things every time. i trust your judgement".
- Roman in Claude Code, 2026-12-15, on #599's prompt lines: "I approve the reader lines".
- The readiness audit of 15 December (the trial-end price, the start points and the missing seed sentence were its findings).
- The rules: [`docs/spec/v5/decided.md`](../spec/v5/decided.md) section 17, items 43 and 45 to 49.

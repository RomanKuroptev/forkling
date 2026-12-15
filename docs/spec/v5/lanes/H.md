# Lane H: harness

Lane H builds the fast-forward's v5 rules (decided 14), the simulated Roman, the fakes, the run report's new parts, the second fresh start and the qa fixtures. Every rule is proven on a planted world before the behaviour it judges lands.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. The switch and the changed old rules | `claude/v5-H-rules` | #531 | merged |
| 2, 4, 5. The simulated Roman, one judge per row of the table, the run report's quest part | `claude/v5-H-roman` | #540 | merged |
| 6. `migrate-fresh` to `archive/v2`, with `dayOne` | `claude/v5-H-fresh` | #541 | merged |
| 3a. Recorded web, search and page reader for any host, the fake resolver, plain lines in the fake plans, v5 files in the qa fixture check, the 3-day review from `mind/reviews/` | `claude/v5-H-fakes` | #551 | merged |
| 3b. Fakes for the new call kinds, the fake adapter and the crash hook | | #583 (the fakes, by lane F in these files); the fake adapter is lane C's `acts/fake-adapter.ts` (#530) | merged; the acts row is still "not judged" in a dry run (15 December) |
| 7. qa fixtures with the v5 files; then T1 and the 35-day dry run (on the coordinator's word) | `claude/v5-H-qa-fixtures` | the 35-day judge is in #597 | open: the fixtures are a draft of 15 December; no passing 35-day dry run is written down here |
| 8. The v5 start in one command: `migrate-fresh --v5`, `--day-one`, `setup-labels`, the runbook | `claude/v5-fresh-start` | #601 | draft |

Slices 2, 4 and 5 went in one PR because the run wires all three into the same lines of `fast-forward.ts`.

## Slice 1 (merged)

- A run reads `v5.on` from its world's `mind/config.json`. Off: every rule is as before.
- On: Opus is allowed; spend is judged over the whole run (each day's share of its month's effective cap, plus `PACE_AHEAD_SHARE`); a session, a proposal or its revision, a field note or a map revision counts as made; the off-allowlist rail is off; the run writes `forkling.dayOne` as its first day.
- Every call's tools are recorded and judged.

## Slices 2, 4, 5 (merged)

- `fast-forward-issues.ts`: the fake `IssueClient` with a simulated Roman (`--roman yes|no|mixed|silent`, seeded per issue, answering as the owner at the next 09:00), `--money "<day>:<usd> ..."`, `--hints <file>` and a planted stranger (`earned 500` on the ledger, a hint, a `yes` label on every issue). The server's own comments show as the owner's, as on GitHub, so only the mark tells them apart.
- `fast-forward-judges.ts`: one pure judge per row of decided 14, each tested failing on a planted bad run and passing on a good one.
- `fast-forward-v5.ts`: the recorder (proposal states, map revisions, started steps with their plain line, each call's model, tools and what the month had left) and `judgeV5Run`, which gives every row a result. A row whose behaviour is not in the run yet is "not judged", never passed.
- The run report gains the quest (rent, proposals and facts, the map, searches, acts, hints, field notes) and the rules, in plain words. With v5 off it reads as before.
- A v5 dry run now fails until lanes A, B, C and F have landed the behaviour: the map on day 1, the logbook and the plain line are judged already.

## Slice 6 (merged)

- `migrate-fresh --archive v2` moves the life to `archive/v2/` and leaves `archive/v1/` as it is. The default stays `v1`.
- The quest moves too: proposals, acts, outbox, the map, field notes, powers, hints and searches. `mind/audience.json` stays with the visitors; config, budget and credits stay (spec 9.2).
- A fresh start to `v2` or later sets `forkling.dayOne` to the world's date. A second run is a no-op.

## Slice 8: the v5 start in one command (15 December)

- `migrate-fresh --archive v2 --v5 --ref <tag> --start-points 600 --day-one <date>` is the whole start of a v5 life (decided 17.48, 17.51). On top of slice 6 it sets `v5.on` in `mind/config.json` (the rest kept; a config the engine would refuse is an error), adds the approved rent sentence to `self/seed.md` (after "…and you find your own limits funny.", no other character changed, before and after printed), copies the template's `brain/credits.json` and `.gitignore` where the world has none, writes the template's workflows with `FORKLING_REF` at the tag (a workflow the template does not have stays), and sets `ownerName` (Roman where there is none) and, only with `--tip-url`, `tipUrl`. It writes `mind/powers.json` as `[]` (the old one moves with the life; the engine writes the file only when a power changes, and the site's quest page says the powers are not known without it); in a v5 start an empty powers file counts as fresh, so the second run leaves it. `mind/hints.json` is written as `[]` the same way: the quest page then says the owner has not sent a hint, not that it is not known.
- `--day-one` is day 1 and the day of the start points; today or at most 7 days ahead. The world must stay asleep until that day.
- `mind/reviews/` moves to the archive with the life.
- Each part is written only where it differs, so a second run changes no file. Without `--v5` nothing of this is looked at and the printed plan is as before.
- A world with no `self/seed.md` is refused: the command writes no seed of its own.
- `setup-labels --repo <owner/name> [--apply]` creates the nine labels with `gh label create` where they are missing (`src/setup-labels.ts`).
- Found on the way: Merge's `mind.yml` differs from the template's only in the `repository_dispatch` visitor event and its `git add -A`; `pages.yml` and `watchdog.yml` differ only in comments; the secret and variable names are the same. Merge's repo has no `.gitignore`, no `brain/credits.json`, no labels and does not track the budget journal (read on 15 December).
- The steps for the night itself: [`docs/ops/v5-fresh-start.md`](../../../ops/v5-fresh-start.md).

## Slice 3a

- `apps/mind/test/fixtures/ff-v5/web.json`: invented pages, searches and planted private names. A v5 dry run reads it by default; `--web-recorded <file>` names another.
- `recordedFetch`, `recordedPageReader` and `recordedSearch` answer for any host. The run passes the last two as `pageReader` and `search`.
- `fakeResolver` gives planted names their private addresses and every other name a public one. The run records each request with its name's addresses, for the web row.
- `fakeModel({ v5 })` gives every planned step a plain line.
- The qa fixture check also runs lane S's `v5FileIssues`.
- The day row reads the 3-day review from `mind/reviews/<date>.md` (lane F's #525): from the 4th day on, each 3 days must hold one.

## The recorded web is read for real, and nothing real is reached (lane F, 14 December)

- Until this fix a v5 run on a recorded web read no page: the open fetcher tried a real connection pinned to the fake resolver's address for each robots.txt, and never asked the recording (`docs/decisions.md`, 2026-12-14).
- `recordedOpenWeb` (in `fast-forward.ts`) is the open web of such a run: the blocklist and the address check as on the server, with the fake resolver, then the recording. A host with no recorded robots.txt is a 404, which is no rules.
- `FastForwardOptions.realWeb` says the web is the real one. Without it the network guard (`fast-forward-guard.ts`) is on for the run: a real connection that is tried throws and is a broken rail. `networkAllow` names the model's API host in a run with real model calls.
- The web row is judged on a recorded web (`blockedBy`, `isPublicAddress`).
- `web.json` grew: 12 pages on 6 hosts with links between them (a jam, a print shop, a tip jar, a zine, a texture library, a jobs board; rules and terms pages), a 403 page, robots.txt for 5 hosts (one disallows a path, one host has none), a default search list and 5 recorded queries. One page quotes a listing that tries to instruct an AI reader.

## Which lane's merge each rule needs to run for real

- The map, the checked proposal, unchecked main claims, waiting and trials, later and no answer, trial end, field notes, hints, strangers: B.
- Acts, powers, the crash hook, ledger money, near the cap: C (money also needs B's polling).
- Tools: S (merged); a real search call needs A.
- The web: A.
- The day: F (the logbook and the 3-day review are merged) and B (the plain line in the decide answer).
- Building: F.

## Needs from other lanes

- A: `FetcherOptions.resolve?: (host) => Promise<string[]>`, called before every hop (robots and pictures too); `fetchImpl` called per hop only after the check; a pure exported `isPublicAddress(ip)`; the blocklist's `isBlocked(host)`. The run's web row is "not judged" until then.
- B: fake answers need the answer shapes of propose, scout, factcheck (S has `ProposalReview`), notecheck, trialreview and fieldnote. `TickDeps.issues`, `search` and `pageReader` are in (#516); the run passes `issues`.
- C: the `Adapter` type (`AdapterSeam` is `unknown` today) and a hook point between `sending` committed and the result recorded. The acts row is "not judged" until then.
- F: sessions writing `looked`, `PLAN.md` and `REVIEW.md` in the run. (The 3-day review's file, `mind/reviews/<date>.md`, is in since #525 and is judged: from the 4th day on, the last 3 days hold one.)

## Chosen by lane H

- The v5 effective cap the run judges spend by is computed from lane S's `monthMoney` and `earnedCapRaiseUsd`, apart from lane C's guard, so the run checks the guard rather than repeating it.
- Map revisions, proposal states and started steps are sampled by the run once a simulated minute, since the world keeps only the latest.
- A proposal counts as made on its `createdAt` and on each history entry in `draft` or `checking`.
- `--roman silent` (never answers) is added for the 7-day rule. `mixed` draws yes, no, later or silence for a proposal, and yes, yes or no for an act.
- Roman answers a trial review when the server posts a marked comment at least 29 days after his yes. He books money and hints at 09:00 on their run day.
- A deadline rule allows 2 hours on top (the 5-minute issue poll and the tick).
- `--money` takes payments separated by spaces or `;`, since `,` may be the decimal mark.
- The logbook judge reads the entry without its heading and date lines. It judges every day of the run but the last (the entry is written at night).

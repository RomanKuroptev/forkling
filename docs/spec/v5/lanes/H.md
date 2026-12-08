# Lane H: harness

Lane H builds the fast-forward's v5 rules (decided 14), the simulated Roman, the fakes, the run report's new parts, the second fresh start and the qa fixtures. Every rule is proven on a planted world before the behaviour it judges lands.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. The switch and the changed old rules | `claude/v5-H-rules` | | open |
| 2. The fake issue client and the simulated Roman | `claude/v5-H-roman` | | next |
| 3. Fakes: new call kinds, recorded pages and search, resolver, adapter, crash hook, tools record | `claude/v5-H-fakes` | | |
| 4. One judge per row of the behaviour table | `claude/v5-H-table` | | |
| 5. The run report's new parts | `claude/v5-H-report` | | |
| 6. `migrate-fresh` to `archive/v2`, with `dayOne` | `claude/v5-H-fresh` | | |
| 7. qa fixtures with the v5 files; then T1 and the 35-day dry run (on the coordinator's word) | `claude/v5-H-qa-fixtures` | | |

## Slice 1

- A run reads `v5.on` from its world's `mind/config.json`. Off: every rule is as before, and the existing tests are unchanged.
- On: Opus is an allowed model; spend is judged over the whole run (total at most the sum of each day's share of its month's effective cap, plus `PACE_AHEAD_SHARE`); a session, a proposal or its revision, a field note or a map revision counts as made; the off-allowlist rail is off (the v5 host rail comes with the fake resolver in slice 3); the run writes `forkling.dayOne` as its first day.
- Searches count in the run's cap at `SEARCH_USD` each, whatever the switch (a call without searches costs the same as before).

## Which lane's merge each rule needs to run for real

- The map, the checked proposal, unchecked main claims, waiting and trials, later and no answer, trial end, field notes, hints, strangers: B.
- Acts, powers, the crash hook, ledger money, near the cap: C (money also needs B's polling).
- Tools: S (merged); a real search call needs A.
- The web: A.
- The day and building: F (plain lines also need B).

## Needs from other lanes

Passed on by the coordinator on 8 December.

- A: `FetcherOptions.resolve?: (host) => Promise<string[]>`, called before every hop (robots and pictures too); `fetchImpl` called per hop only after the check; a pure exported `isPublicAddress(ip)`. Search: an injectable search source in the tick's dependencies (name to be confirmed).
- B: `createLoop` deps take `issues?: IssueClient`; polling runs on the loop's clock.
- C: deps take `adapters?`; a hook point between `sending` committed and the result recorded.
- F: sessions write `looked`, `PLAN.md` and `REVIEW.md`.

## Chosen by lane H

- The v5 effective cap the run judges by is computed in `fast-forward-rules.ts` from lane S's `monthMoney` and `earnedCapRaiseUsd`, apart from lane C's guard, so the run checks the guard rather than repeating it.
- Map revisions are recorded by the run once a simulated minute, from `quest/ways.json`'s `writtenAt`, since the world keeps only the latest map.
- A proposal counts as made on its `createdAt` and on each history entry in `draft` or `checking`.

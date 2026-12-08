# Lane C: acts and money

Lane C builds the money (the effective cap under v5, the ledger issue, the models per call kind) and the act frame (acts, the outbox, powers, the fake adapter, the act issue and the send). Everything is behind `v5.on`.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Models and the cap: the Opus price, searches in the cost, `modelFor`, the v5 effective cap, `readMoney` | `claude/v5-C-models` | (this PR) | open |
| 2. The ledger issue and the money in health | `claude/v5-C-ledger` | | next (safety review) |
| 3. The act frame and powers, the tools check | `claude/v5-C-acts` | | (safety review) |
| 4. The act queue and the send | `claude/v5-C-send` | | (safety review) |

## The Opus price (decided 9.2)

Read on 8 December 2026 at https://platform.claude.com/docs/en/about-claude/pricing.md. Prices are per million tokens:
- Opus 5.5: $4 in, $20 out, $5 for a cache write (5 minutes), $0.20 for a cache read. Lane S had put $0.40 for the cache read. It is now $0.20, pinned by a test.
- Sonnet 5.5: the page says $0.10 for a cache read, and `PRICES` has $0.20. That is a v4 number and only ever too high, so it stays as it is: changing it would change v4's recorded costs. It is reported to the coordinator.
- Web search: $10 per 1,000 searches, so `SEARCH_USD = 0.01` is right. Its result tokens are billed as input, which the token count already covers.

## What slice 1 does

- `costUsd` adds `searches × SEARCH_USD`. The batch discount never halves a search.
- `Money` in `budget.ts` is `readonly Credit[] | CapMoney`. `CapMoney` is `{credits, timezone, v5: true}`. Every guard takes `Money` where it took `credits`:
  - `effectiveCapUsd`, `moneyInUsd`, `guardLedger`, `paceUsd`, `paceAhead`, `creativeModel` and `canSpend`
  - and the new `modelFor`
- With a plain list (v5 off), the cap is exactly v4's: every credit counts, by its UTC month. A test pins that.
- With `CapMoney`, the cap is `capUsd` + the month's gifts + `earnedCapRaiseUsd`, counted in the local month. Both numbers come from `@forkling/schema` (`monthMoney`, `earnedCapRaiseUsd`), the same ones `questSummary` uses.
- `modelFor(kind, ledger, money)` places the v5 call kinds. The threshold is $1.50 from the effective cap:
  - scout, propose, trialreview, buildplan and buildreview: Opus, and Sonnet near the cap.
  - factcheck, notecheck and actcheck: always Sonnet. `canSpend` makes a check wait.
  - fieldnote: Sonnet, and Haiku near the cap.
  - search: Haiku.
- `readMoney(dir)` in `credits.ts` gives the plain list unless `mind/config.json` parses and has `v5.on`. With v5 on, it adds `forkling.json`'s time zone.
- `builds/complete.ts` now reads `readMoney`, a one-line swap approved by the coordinator.

## Needs from other lanes

- **Lane B, `tick/context.ts:149`:** `credits: readonly Credit[]` becomes `credits: Money` (`import type { Money } from '../budget.ts'`). After that, lane C swaps `readCredits(dir)` for `readMoney(dir)` in `readWorld`, with `WorldFiles.credits: Money`. Asked of the coordinator; until then readWorld is unchanged.
- **Lane B, `serve.ts:146`:** `readCredits(dir)` becomes `readMoney(dir)`, imported from `./credits.ts`.
- **Lane F, `builds/session-job.ts:53`:** `readCredits(dir)` becomes `readMoney(dir)`, imported from `../credits.ts`.
- **Callers of the v5 kinds (lanes A, B and F):** take the model from `modelFor(kind, t.budget, t.credits)`. Do not name it. The answer to a hint is a `reply` on Haiku (decided 4.3), and its caller names Haiku.

## Schema additions

None yet. Slice 3 adds an optional `Act.reason` (≤140), as the coordinator approved.

## Chosen by lane C

- A search's $0.01 is added after the batch discount, so a batch never halves it.
- `readMoney` falls back to the plain list when `mind/config.json` does not parse. This matches `readMindConfig`, where a broken config leaves every switch off.
- An unset time zone reads as UTC, the schema's default for `forkling.json`.

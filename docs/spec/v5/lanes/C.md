# Lane C: acts and money

Lane C builds the money (the effective cap under v5, the ledger issue, the models per call kind) and the act frame (acts, the outbox, powers, the fake adapter, the act issue and the send). Everything is behind `v5.on`.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Models and the cap: the Opus price, searches in the cost, `modelFor`, the v5 effective cap, `readMoney` | `claude/v5-C-models` | #513 | merged |
| 2. The ledger issue and the money in health | `claude/v5-C-ledger` | #522 | merged |
| 2b. The ledger follow-up: credits remember their issue, the temporary file, the quote reply | `claude/v5-C-ledger2` | (this PR) | open |
| 3. The act frame and powers, the tools check | `claude/v5-C-acts` | | (safety review) |
| 4. The act queue and the send | `claude/v5-C-send` | | (safety review) |

## The Opus price (decided 9.2)

Read on 8 December 2026 at https://platform.claude.com/docs/en/about-claude/pricing.md. Prices are per million tokens:
- Opus 5.5: $4 in, $20 out, $5 for a cache write (5 minutes), $0.20 for a cache read. Lane S had put $0.40 for the cache read. It is now $0.20, pinned by a test.
- Sonnet 5.5: the page says $0.10 for a cache read, and `PRICES` has $0.20. It stays at $0.20 for now, as the coordinator decided (see "Follow-ups for the coordinator").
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

## What slice 2 does

- `parseLedgerComment(body)` reads the first line of a comment:
  - `earned 3.50 <where> <note>`, `gift 5.00 <note>` or `spent 4.00 <what>`, in any case, with an optional `$`.
  - The decimal point is `.` or `,`, with at most 2 decimals. So `1,000` is refused, not read as $1.
  - The amount runs from $0.01 to $9,999.99. `earned` needs a `<where>`.
- `syncLedger({issues, dir})` is one poll of the pinned ledger issue:
  - It acts only on comments that are `OWNER` and do not carry `<!-- forkling -->`. Strangers, collaborators and the server's own comments are ignored and passed on to nothing.
  - It books one credit per comment id, with `at` set to the comment's creation time, so the credit counts in the month of the comment.
  - An edited comment is read again. A deleted comment, or one edited into something unreadable, loses its credit.
  - The credits written by hand before v5 (those without a `comment`) stay as they are.
  - It writes `brain/credits.json` only when something changed.
  - It answers each version of a comment of Roman's once. The answer starts with "Merge (an AI) writes:", says what was booked or how to write the line, and carries the mark and a hidden key `re:<id>@<updatedAt>`. Because the key is on the issue itself, there is no state file. It answers at most 10 comments a poll.
- After the safety review of #522:
  - **The plain list holds the guard too.** Through the plain list (v5 off, a reader not yet on `readMoney`, or a rollback), `effectiveCapUsd` now adds only gifts, plus `earnedCapRaiseUsd` in UTC. So `earned 350` adds at most $20 and `spent` is never added. Credits from before v5 have no kind and read as gifts, so today's number is unchanged, and a test pins that.
  - **`syncLedger` does nothing unless the world's money is v5.**
  - **A credits file it cannot read stops it** before anything is written. It writes to `credits.json.tmp`, renames that over the file, and runs `Credits.parse` first.
  - **A credit remembers its issue** (`Credit.issue`). It is dropped only when its comment is gone from that same issue, so Roman deleting his only comment removes its credit (decided 6.3). Credits booked on another issue (a closed or replaced ledger issue) are kept.
  - A failed rename removes `credits.json.tmp`.
  - A quote reply of Merge's own answer ("> Booked earned $12.00 from jam …") books nothing.
  - **Only the server's own answers carry a reply key that counts.** They must be `OWNER` and carry the mark.
  - **A second ledger line anywhere** (quoted, fenced or in a list) makes the whole comment unreadable, and it is answered as such. A quoted or fenced first line is refused. An `earned` line's where must start with a letter or a digit.
  - `questMoney(money, month)` takes the budget's month, which is also the cap's month. A test checks it against `questSummary`'s numbers in every sample world, and that each sample world's time zone is Europe/Stockholm.
- Health: under v5, `spend.quest` holds `{earnedUsd, rentUsd, ownUsd, giftsUsd, spentUsd, capRaiseUsd}`. These come from `questMoney`, which uses the same `monthMoney` and formulas as `questSummary`. A test pins that they equal each sample world's `now.json`. With v5 off the field is absent.

## Gates before v5.on

These must be done before Roman switches `v5.on` for Merge:
- The `readMoney` swaps: `world.ts:133` (`readWorld`, lane C, once lane B's `credits: Money` is on main), `serve.ts:158` (lane B) and `builds/session-job.ts:53` (lane F). Until then the real guard counts the cap by UTC month with no earned raise, and health's quest block never appears.
- `syncLedger` has a caller (lane B's intake), and the `brain/credits.json` it writes is committed by the server's own push.

## Needs from other lanes

- **Lane B, `tick/context.ts:149`:** `credits: readonly Credit[]` becomes `credits: Money` (`import type { Money } from '../budget.ts'`). After that, lane C swaps `readCredits(dir)` for `readMoney(dir)` in `readWorld`, with `WorldFiles.credits: Money`. Asked of the coordinator; until then readWorld is unchanged.
- **Lane B, `serve.ts:146`:** `readCredits(dir)` becomes `readMoney(dir)`, imported from `./credits.ts`.
- **Lane F, `builds/session-job.ts:53`:** `readCredits(dir)` becomes `readMoney(dir)`, imported from `../credits.ts`.
- **Lane B, the poll:** `{module: 'credits.ts', function: 'syncLedger', list: V5_INTAKE, position: first}`. Call it as `await syncLedger({ issues: t.deps.issues, dir: t.dir })` when `issues` is set, `v5.on` is true and Merge is awake or asleep (it calls no model). Run it every 5 minutes on the loop's clock, not every tick. If it throws (GitHub is down), log a note and go on; the next poll retries. Its file change goes into the server's commit like every other.
- **Callers of the v5 kinds (lanes A, B and F):** take the model from `modelFor(kind, t.budget, t.credits)`. Do not name it. The answer to a hint is a `reply` on Haiku (decided 4.3), and its caller names Haiku.

## Follow-ups for the coordinator

- **The Sonnet 5.5 cache-read price.** https://platform.claude.com/docs/en/about-claude/pricing.md (read 8 December 2026) gives $0.10 per million tokens, and `PRICES` in `budget.ts` has $0.20. The coordinator decided on 8 December to leave it for now: it only overstates cost, and changing it would change the live Merge's recorded costs. It is to be decided with Roman.
- **The `readWorld` swap.** Once lane B's `credits: Money` line in `tick/context.ts` is on main, lane C swaps `readCredits(dir)` for `readMoney(dir)` in `readWorld` and sets `WorldFiles.credits: Money`. It waits for the coordinator's word.

## Schema additions

- `Health.spend.quest` (optional, strict): the month's money by kind under v5. It is added in slice 2.
- `Credit.issue` (optional): the ledger issue a booked credit came from (slice 2b, asked by the coordinator).
- Slice 3 adds an optional `Act.reason` (≤140), as the coordinator approved.

## Chosen by lane C

- A search's $0.01 is added after the batch discount, so a batch never halves it.
- `readMoney` falls back to the plain list when `mind/config.json` does not parse. This matches `readMindConfig`, where a broken config leaves every switch off.
- An unset time zone reads as UTC, the schema's default for `forkling.json`.
- Ledger amounts above $9,999.99 are refused as a typo. An `earned` line must name where.
- The source of a gift is `roman`, and the source of spent money is `surplus`.
- A ledger comment that cannot be read is answered once, with the three forms, and books nothing.

# Lane C: acts and money

Lane C builds the money (the effective cap under v5, the ledger issue, the models per call kind) and the act frame (acts, the outbox, powers, the fake adapter, the act issue and the send). Everything is behind `v5.on`.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Models and the cap: the Opus price, searches in the cost, `modelFor`, the v5 effective cap, `readMoney` | `claude/v5-C-models` | #513 | merged |
| 2. The ledger issue and the money in health | `claude/v5-C-ledger` | #522 | merged |
| 2b. The ledger follow-up: credits remember their issue, the temporary file, the quote reply | `claude/v5-C-ledger2` | #544 | merged |
| 3. The act frame and powers, the tools check | `claude/v5-C-acts` | #527 | safety findings 1 to 5 fixed; waiting for the review again |
| 4. The act queue and the send | `claude/v5-C-send` | #530 (stacked on #527) | safety findings 6 to 15 fixed; waiting for the review again |
| 5. The budget journal: no paid call is lost when a tick throws | `claude/v5-C-journal` | see the PR | waiting for the safety review |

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

## What the budget journal does

Under v5 a tick that throws after a paid call used to lose that call: the ledger lived in memory until `tick/write.ts` wrote `brain/budget.json`. The journal (`apps/mind/src/budget.ts`) fixes that.
- `recordJournaled(ledger, call, journal)` books the call as `recordCall` does. With `journal = {dir}` it also appends one line `{"n": journalN + 1, "call": …}` to `brain/budget-journal.jsonl`, fsynced before it returns, and the ledger's `journalN` becomes that number. With `null` it is exactly `recordCall`. It is a separate name from `recordCall` because `calls.reduce(recordCall, …)` passes an index as the third argument.
- `foldBudgetJournal(dir, ledger, timezone)` books the entries with `n` above `ledger.journalN`, in order, each once. It only reads.
- `pruneBudgetJournal(dir)` runs after the tick's writes. It reads `journalN` from `brain/budget.json` on disk, never from memory, drops the lines that file already counts and deletes the journal when nothing is left. So a crash between the budget write and the prune double-counts nothing, and a crash before the budget write loses nothing.
- `readBudgetNow(dir, month, timezone)` is the ledger for a guard outside a tick: `brain/budget.json`, plus the journal when v5 is on, rolled to `month`. It only reads. With v5 off it is what `serve.ts`, `session-job.ts` and `complete.ts` read today.
- A torn last line (a crash mid-append, so no newline) is skipped, never a throw. The next append cuts it off first, so it never becomes a middle line.
- Any complete line that is not an entry makes the journal `unreadable`. More than 1,000 lines without a clean tick makes it `too long`. A line that cannot be written makes it `unwritable`, and the call is still booked. Each sets `ledger.journalProblem`, and `canSpend` then says no to every call, so the month counts as at the cap. The prune leaves an unreadable journal as it is, for Roman to look at. The next fold of a clean journal clears the problem.
- **The other-month rule.** An entry of a later month than the ledger rolls the ledger forward to that month first (the old month goes to history) and is booked there. An entry of an earlier month is dropped: that month is closed and cannot move the cap the guard reads now. It still counts as seen.
- With v5 off nothing reads or writes the journal: `recordCall` is unchanged, `rollLedger` adds no `journalN` to a ledger that never had one, and `pruneBudgetJournal` does nothing while `brain/budget.json` has no `journalN`. Tests pin each of these.
- There is no extra commit. The journal is normally deleted before the tick's commit. After a crash its lines go into the next ordinary commit.

## Gates before v5.on

These must be done before Roman switches `v5.on` for Merge:
- The `readMoney` swaps: `world.ts:133` (`readWorld`, lane C, once lane B's `credits: Money` is on main), `serve.ts:158` (lane B) and `builds/session-job.ts:53` (lane F). Until then the real guard counts the cap by UTC month with no earned raise, and health's quest block never appears.
- `syncLedger` has a caller (lane B's intake), and the `brain/credits.json` it writes is committed by the server's own push.
- The budget journal lines below (lanes B and F) are on main. Until then the journal is never written, and a tick that throws after a call loses that call, as today.

## What slice 3 does

- `acts/adapter.ts` defines the `Adapter` interface:
  - `{id, describe, limits {maxTargets, maxFiles, maxBytes, perDay}, keyEnv, check, send}`.
  - The frame's own ceiling is `FRAME_LIMITS`.
  - `adapterKey(adapter, env)` reads only the variable the adapter names, at send time. The key never reaches a file, a prompt or a message.
- `acts/fake-adapter.ts` is the fake (`id: 'fake'`). It records its sends and makes `fake://<place>/<act id>`. A test pins that no file in `src/` imports it, except the fast-forward files.
- `acts/hash.ts`:
  - `readOutbox(dir, act)` reads `outbox/<id>/` once: the act's files with their bytes, and every file there with its bytes' sha256. A link anywhere (`outbox/`, the act's folder, anything in it) refuses it.
  - `hashOf(act, snapshot)` hashes `sendableOf(act)` (id, proposal, adapter, places and texts, files, link: everything the adapter is given) and the listing. `outboxHash(dir, act)` is the hash on disk now, or null when the outbox cannot be read safely.
  - A file slipped into the outbox folder changes the hash. So does a missing file.
  - The act's state, issue, results and reason are not part of it.
- `acts/powers.ts`:
  - `syncPowers` is pure. Powers come only from the proposal's `granted` (the needs as they stood at Roman's yes), never from `needs`. In trial or review gives `trial`, `kept` gives `kept`; anything else, a proposal that is gone, or an adapter no longer in `granted` gives `revoked`.
  - A power is one adapter for one proposal, so another running trial keeps the adapter granted.
  - A revoked power never comes back on its own.
  - `syncPowersStep(dir, nowIso)` reads the proposals and writes `mind/powers.json` when it changes. It does nothing while v5 is off.
- `acts/draft.ts`, `draftAct({dir, proposal, draft, adapters, nowIso})`:
  - It refuses everything while v5 is off.
  - The proposal must be a running trial.
  - The adapter must be one of the engine's and granted **for that trial**.
  - Each trial may have one open act (drafted, waiting, approved or sending).
  - Files come only from `projects/`, `works/`, `art/`, `fieldnotes/` and `notebook/`, as plain paths with no dot folders. Every part of the path is looked at with `lstat`, a link anywhere refuses it, and the real path must stay inside the world.
  - A place's text, or a file that decodes as text, that `claimsHuman` refuses it.
  - The frame's and the adapter's limits hold, and so does the adapter's `check` on the real bytes.
  - It writes `acts/<proposal>-<n>.json` and the outbox with its hash. A refusal says why and leaves nothing behind.
- `readTools(dir, {adapters})` in `world.ts`:
  - With v5 off, or a config that does not parse, every act entry stops the engine, as before.
  - Under v5, an act entry passes only when its id is an engine adapter **and** is granted. In production no adapters are passed, so a real act entry still stops the engine.
  - `readWorld` passes `{adapters}` on.

## Needs from other lanes

- **Lane B, `tick/context.ts:149`:** `credits: readonly Credit[]` becomes `credits: Money` (`import type { Money } from '../budget.ts'`). After that, lane C swaps `readCredits(dir)` for `readMoney(dir)` in `readWorld`, with `WorldFiles.credits: Money`. Asked of the coordinator; until then readWorld is unchanged.
- **Lane B, `serve.ts:146`:** `readCredits(dir)` becomes `readMoney(dir)`, imported from `./credits.ts`.
- **Lane F, `builds/session-job.ts:53`:** `readCredits(dir)` becomes `readMoney(dir)`, imported from `../credits.ts`.
- **Lane B, the poll:** `{module: 'credits.ts', function: 'syncLedger', list: V5_INTAKE, position: first}`. Call it as `await syncLedger({ issues: t.deps.issues, dir: t.dir })` when `issues` is set, `v5.on` is true and Merge is awake or asleep (it calls no model). Run it every 5 minutes on the loop's clock, not every tick. If it throws (GitHub is down), log a note and go on; the next poll retries. Its file change goes into the server's commit like every other.
- **Lane B, `tick/v5-seams.ts`:** replace `export type AdapterSeam = unknown` with `export type { Adapter as AdapterSeam } from '../acts/adapter.ts'`, or point `TickDeps.adapters` at `Adapters` from `../acts/adapter.ts`.
- **Lane B, `tick/create.ts`:** `readWorld(dir, monthFor)` becomes `readWorld(dir, monthFor, { adapters: deps.adapters })`, so a granted fake passes the stop in a fast-forward run.
- **Lane B, powers:** `{module: 'acts/powers.ts', function: 'syncPowersStep', list: V5_INTAKE, position: after the step that writes the proposal states from Roman's labels}`. Call it as `syncPowersStep(t.dir, t.nowIso)`; it returns whether `mind/powers.json` changed.
- **Lane B, `decision.ts`, the act draft:** the answers of a write, tinker or build step get an optional field `act`, allowed only when the step carries `proposal`:
  `act: z.object({ adapter: AdapterId, targets: z.array(ActTarget).min(1).max(10), files: z.array(z.string().max(200)).max(20), link: z.string().max(500).nullable() }).strict().nullable().optional()`
  (`AdapterId` and `ActTarget` come from `@forkling/schema`). When the answer has one, call `draftAct({ dir: t.dir, proposal: step.proposal, draft: answer.act, adapters: t.deps.adapters ?? {}, nowIso: t.nowIso })` and put `reason` into the step's result when it is refused. The act issue is slice 4's.
- **Lane B, the proposal queue, `granted`:** when the code reads Roman's `yes` on a proposal issue and moves it to `trial`, it also writes `granted: [...proposal.needs]` in the same write, and never changes `granted` after that (a send-back or edit later does not touch it). Powers are granted only from `granted`. `Proposal.granted` is a new optional schema field (lane C, below).
- **Callers of the v5 kinds (lanes A, B and F):** take the model from `modelFor(kind, t.budget, t.credits)`. Do not name it. The answer to a hint is a `reply` on Haiku (decided 4.3), and its caller names Haiku.

- **The budget journal, lane B** (all of it behind v5; with v5 off each line below leaves behaviour and `brain/budget.json` byte-for-byte as today):
  - `tick/context.ts`, the `Tick` type: add `journal: BudgetJournal | null` (`import type { BudgetJournal } from '../budget.ts'`).
  - `tick/create.ts`, where the `Tick` is built: `journal: v5On ? { dir } : null`, with `v5On` from the config the tick already reads (`config.v5.on`).
  - `tick/create.ts:48`: `for (const call of outside) budget = recordJournaled(budget, call, v5On ? { dir } : null)`.
  - `tick/ask.ts:59`, `tick/sleep.ts:137` and `tick/wander.ts:180`: `t.budget = recordJournaled(t.budget, call, t.journal)`.
  - `tick/jobs.ts:54` (`settleJobs`) stays `recordCall(t.budget, call)`, with no journal. A job's result file stays on disk until `mind.jobs.seen` is written, so it is already durable; journalling it would count it twice after a crash before `seen` is written.
  - `world.ts:155` (`readWorld`): `const stored = readJson(dir, 'brain/budget.json', BudgetLedger, { month: monthFor(forkling) })`, then `budget: v5OnIn(dir) ? foldBudgetJournal(dir, stored, forkling.timezone) : stored` (`v5OnIn` from `./acts/adapter.ts`). Lane C can make this edit itself if the coordinator prefers; it is lane C's guard.
  - `tick/write.ts`, after the `brain/budget.json` line (98) and outside its `if`: `pruneBudgetJournal(dir)`. It does nothing while `brain/budget.json` has no `journalN`.
  - `serve.ts:149-158` (the notes `ledger`): `return guardLedger(readBudgetNow(dir, monthOf(timezone, Date.now()), timezone), readCredits(dir))`.
  - `health.ts`, in `spend`: `...(budget.journalProblem ? { journal: budget.journalProblem } : {})`, and in the warnings: `` if (budget.journalProblem) warnings.push(`budget journal ${budget.journalProblem}: no model calls until brain/budget-journal.jsonl is looked at`) `` (put first, beside the credit warning). `Health.spend.journal` is in the schema.
- **The budget journal, lane F:**
  - `builds/session-job.ts:44-55` (`ledgerOnDisk`): `return guardLedger(readBudgetNow(dir, month, timezone), readMoney(dir))`, with the world's time zone passed in. Its `calls.reduce(recordCall, …)` stays as it is: a job only hands its calls back in its result, and the mind books them in `settleJobs`.
  - `builds/complete.ts:30-32`: `let ledger = guardLedger(readBudgetNow(o.dir, monthOf(timezone, o.nowMs), timezone), readMoney(o.dir))`. Its `recordCall(ledger, call)` at line 43 stays: that ledger is the guard's copy, never written.
  - Only the mind process appends to the journal. A build session or job never calls `recordJournaled`.

## Follow-ups for the coordinator

- **The Sonnet 5.5 cache-read price.** https://platform.claude.com/docs/en/about-claude/pricing.md (read 8 December 2026) gives $0.10 per million tokens, and `PRICES` in `budget.ts` has $0.20. The coordinator decided on 8 December to leave it for now: it only overstates cost, and changing it would change the live Merge's recorded costs. It is to be decided with Roman.
- **The `readWorld` swap.** Once lane B's `credits: Money` line in `tick/context.ts` is on main, lane C swaps `readCredits(dir)` for `readMoney(dir)` in `readWorld` and sets `WorldFiles.credits: Money`. It waits for the coordinator's word.

## Schema additions

- `Health.spend.quest` (optional, strict): the month's money by kind under v5. It is added in slice 2.
- `Credit.issue` (optional): the ledger issue a booked credit came from (slice 2b, asked by the coordinator).
- `Act.reason` (optional, ≤140), added in slice 3 as the coordinator approved: why an act was returned or failed.
- `Proposal.granted` (optional, up to 2 adapter ids), added in slice 3 for safety finding 4: the needs at Roman's yes. `formatProposal` leaves it out while it is unset, so older files read and write as before.
- `SENDABLE_KEYS`, `SendableAct` and `sendableOf` in `acts.ts`: the fields an adapter is given and the hash covers.
- `Act.sendingAt` (optional): when the act was set to `sending`; the daily limit counts by it.
- `BudgetLedger.journalN` (optional, a whole number ≥ 0) and `BudgetLedger.journalProblem` (optional: `unreadable`, `unwritable`, `too long`): the budget journal. Never present while v5 is off.
- `Health.spend.journal` (optional, the same three values): health says why the guard has stopped.

## Chosen by lane C

- A search's $0.01 is added after the batch discount, so a batch never halves it.
- `readMoney` falls back to the plain list when `mind/config.json` does not parse. This matches `readMindConfig`, where a broken config leaves every switch off.
- An unset time zone reads as UTC, the schema's default for `forkling.json`.
- Ledger amounts above $9,999.99 are refused as a typo. An `earned` line must name where.
- The source of a gift is `roman`, and the source of spent money is `surplus`.
- The budget journal's month rule: a later month rolls the ledger forward, an earlier month is dropped (see "What the budget journal does").
- `settleJobs` books without the journal, because result files are already durable until `seen` is written.
- A ledger comment that cannot be read is answered once, with the three forms, and books nothing.
- An act may take files only from what Merge made: `projects/`, `works/`, `art/`, `fieldnotes/` and `notebook/`. Dot files and dot folders are never allowed.
- An act id is `<proposal>-<n>`, numbered after the trial's earlier acts.
- `unknown` counts as a closed act: it never blocks a new draft, and it is never sent again.
- The frame's ceiling is 10 places, 20 files, 10 MB and 10 sends a day. Each adapter may set lower limits.
- An adapter is granted for an act only through a power held by **that** trial, not by any trial.
- A file that is not UTF-8, or holds a NUL, is not read for `claimsHuman`: it is not words.

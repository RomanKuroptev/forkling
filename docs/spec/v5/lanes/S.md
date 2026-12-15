# Lane S: shapes

Lane S adds every new v5 shape, constant and pure function, behind the switch, with no change in behaviour. The full contract for the other lanes is at the end of this file once the last slice is merged.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Schemas, config, `questSummary` | `claude/v5-S-schemas` | #506 | merged |
| 2. The verb, prices, plan checks, the quest board, llm and budget types, `IssueClient`, readers and writers, template | `claude/v5-S-sim` | #507 | merged |
| 3. The three sample worlds | `claude/v5-S-samples` | #508 | merged |
| 4. `plannerModel` (the morning plan on Sonnet by a switch), the Sonnet cache-read price, cache tokens in the tick log | `claude/v5-S-planner-model` | #594 | merged in the integration #597 |

Nothing is blocked. Lane S is done once slice 3 is merged.

## Chosen by lane S

These are small engineering choices that the spec left open. Each binds the lanes only through the contract below.

**Files and shapes**
- A proposal file's body is made from its front matter and is never read back. The front matter is the record.
- `mind/powers.json` and `mind/hints.json` are top-level arrays, as decided.md writes them. `quest/ways.json` is `{writtenAt, ways}`, so code can tell when the map is due.
- A hint's id is the GitHub comment id, as a number. A credit's `comment` is a number too.
- `Way.allowsAi.found` is `boolean | null`; null means "page not read".
- `HttpsUrl` allows at most 500 characters.
- The search day keeps at most 40 searches and 20 results each. The audience file keeps 104 weeks.
- `IssueClient` lives in a types-only file, `apps/mind/src/issues-types.ts`. That keeps `issues.ts` free for lane B's real client.

**Rules in code**
- `PROJECT_EXTENSIONS` stays as in v4, and `PROJECT_EXTENSIONS_V5` adds `.csv`. This keeps the session check unchanged while v5 is off.
- `validate-pr` allows `PLAN.md` and `REVIEW.md` up to 64 KB each.
- `Project.proposal`, `Project.measure` and `ProjectSession.looked` are optional, not defaulted, so every existing caller that builds a project still compiles.
- `LlmRequest` stays an interface, with a second type parameter `K`. A union would have broken the call sites that pass a `CallKind` variable.

**Prices and the board**
- The prices are the official list's, last read on 14 December 2026: cache reads are $0.01 (Haiku), $0.10 (Sonnet) and $0.20 (Opus) per million tokens. (Lane S first wrote Opus's at $0.40; lane C corrected it on 8 December, and slice 4 corrected Sonnet's from $0.20.)
- The quest board's foot is 2.4 by 0.6 m. It stands 2 m beside the Workshop's front right corner, else the left, else out in front. It keeps 1.5 m from every place. The grid blocks it with a 0.3 m margin.

**Where things live**
- The sample worlds live in `test/fixtures/v5/`, outside the qa fixture list, which belongs to lane H. Their loader is a plain file imported by path. A `@forkling/schema/samples` export would have needed Node types in the schema package.

## Contract for the other lanes

This section matches the merged code. Every name below is exported from the place given. "Absent while v5 is off" means the caller leaves the field out until it reads `config.v5.on`.

### `@forkling/schema` (`packages/schema/src/`)

**Config** (`config.ts`):
- `MindConfig` gains these keys, each with its default:
  - `v5: { on }` (default `false`)
  - `blocklist: string[]` (lowercase host names)
  - `actsWithoutAsking: string[]` (adapter ids)
  - `builderModel` (`'claude-haiku-5-5' | 'claude-sonnet-5-5'`, default Haiku)
  - `plannerModel` (the same two, default Sonnet from 14 December: decided 9.5): the model of the `morning` call under v5, through `modelFor('morning', ledger, money, { plannerModel })`
- `MindConfig` is a strict object. No other lane adds a key without the coordinator.

**Credits** (`credits.ts`):
- `Credit` gains optional `kind`, `earned`, `proposal` and `comment` (the GitHub comment id).
- `CreditKind` is `'earned' | 'gift' | 'spent'`.
- `creditKind(c)` is the one reader: it returns `kind`, else `earned` when `earned` is true, else `gift`. Every credit from before v5 reads as a gift.

**`forkling.json`** (`world.ts`):
- `Forkling` gains optional `dayOne` (a local `YYYY-MM-DD`) and `tipUrl` (https).

**`Intention`** (`intention.ts`):
- `Intention` gains optional `plain` (≤60). Lane B or F copies a step's plain line into it when the step starts.

**The plan** (`goals.ts`):
- `PlanStep` gains these optional fields:
  - `plain` (≤60)
  - `proposal` (a proposal id)
  - `kind: 'fieldnote'` (a write step only; its `targetId` is its `from`, a proposal id or `ways`)
  - `query` (≤200; a wander only; the `targetId` stays the question in Merge's plain words)
- `Goals.long` gains optional `project`: the big work.

**Projects** (`project.ts`):
- `Project` gains `proposal` and `measure`, each nullable and optional.
- `ProjectSession` gains optional `looked`.
- `MAX_SESSION_TURNS` is 40. It is the schema's ceiling; the live limit is `SESSION_LIMITS.turns` in `builds/session.ts` (lane F).
- `PROJECT_EXTENSIONS` is unchanged. `PROJECT_EXTENSIONS_V5` adds `.csv`, and lane F uses it when v5 is on.
- `PROJECT_DOCS` is `['PLAN.md', 'REVIEW.md']`, at `projects/<id>/`.

**`now.json`** (`now.ts`):
- `NowJson` gains optional `plain` (≤60 or null) and `quest: QuestSummary`.

**Mind state** (`mind.ts`):
- `MindState.prices` gains optional `propose` and `fieldnote`.

**Shared** (`acts.ts`):
- `HttpsUrl`: an https address of at most 500 characters.

**Proposals** (`proposal.ts`):
- Constants and helpers:
  - `PROPOSAL_LIMITS`: `{checks: 3, trials: 2, trialDays: 30, noAnswerDays: 7, resendDays: 14, words: 250, facts: 8}`
  - `ProposalId`
  - `ProposalState`: draft, checking, returned, checked, waiting, trial, review, kept, dropped, ended, no, later, failed
  - `RUNNING_TRIAL_STATES` (trial, review, kept) and `isRunningTrial(state)`
- `Fact`: `{claim, url, quote 12..300, main}`.
- `ProposalHistory`: `{at, state, reason ≤140}`.
- `Proposal` (strict):
  - `id`, `title`, `want`, `need`, `risk`, `measure`, `facts[1..8]` (exactly one is `main`)
  - `needs[≤2]`, `opens`, `state`, `checks`, `issue`, `createdAt`, `sentAt`, `answeredAt`
  - `trial {startedOn, endsOn}`, required in trial, review and kept
  - `review`, `endReason`, `history`
  - The four parts are 250 words at most together.
- `ProposalInput` is its input type.
- `FactCheck`: `{url, found, readError}`.
- `ProposalReview` (also the second reader's structured output): `{facts[{supports, why}], unsupported[], ruleBroken {rule, forGood}, moreThanOneSetup, mainClaimChecked, romanPartMissing, measurable, verdict}`.
- `ProposalCheck`: `{proposal, checkedAt, facts: FactCheck[], review: ProposalReview | null}`, stored at `proposals/<id>.check.json`.
- File helpers:
  - `formatProposal(p)` and `parseProposal(text)`: the file is front matter of one JSON value per line, plus a body made from it that is not read back.
  - `frontMatter(text)` and `bodyOf(text)`.

**Acts** (`acts.ts`):
- `AdapterId`.
- `ActState`: drafted, waiting, approved, sending, sent, failed, unknown.
- `ActTarget {place, text|null}` and `ActResult {place, address, at}`.
- `Act {id, proposal, adapter, targets[1..10], files[], link, sha256, state, issue, results[]}`.
- `PowerState` (trial, kept, revoked) and `Power {adapter, proposal, grantedAt, state, approvalsInARow}`.
- `Powers`: a top-level array.
- `linkMark(place, actId)` gives `<place>-<actId>`; `withLinkMark(url, place, actId)` sets `?from=`.

**The quest's files** (`quest.ts`):
- The map of ways:
  - `Way`: `allowsAi {quote, found: boolean | null}`; null means "page not read".
  - `WaysMap {writtenAt, ways ≤25}`, and `MAX_WAYS`.
  - `PROPOSE_WAYS = 'ways'`.
- Field notes:
  - `FIELD_NOTE_WORDS = 150` and `MAX_FIELD_NOTES_PER_WEEK = 2`.
  - `FieldNoteState` and `FieldNote {id, title, from, finding, sources[{url, quote}], state, writtenAt, checkedAt, body}`.
  - `formatFieldNote` and `parseFieldNote`.
- Hints:
  - `HINT_LIMITS {perWeek: 3, answerWords: 60, dueHours: 48}`.
  - `Hint {id: number (comment id), at, text, passedAt, answer, answeredAt}`, and `Hints` (an array).
  - `hintTarget(id)` gives `hint:<id>`; `parseHintTarget(target)` gives the id number or null.
- Searches: `SearchResult {title, url, cited|null}` and `SearchDay {date, searches[{at, query, results[]}]}`. Lane A may widen these, additively.
- Audience: `Audience {weeks[{week, visitors, returning, notes, byMark}]}`.

**Quest numbers** (`quest-summary.ts`):
- Constants and helpers:
  - `RENT_USD = 23` and `EARNED_RAISE_MAX_USD = 20`
  - `localDateIn(tz, ms)`
  - `dayNumber(dayOne, today)`: day 1 is `dayOne` itself
  - `monthMoney(credits, month, tz)` gives `{earnedUsd, giftsUsd, spentUsd}`, counting each credit in its month in the world's time zone
  - `earnedCapRaiseUsd(credits, month, tz)` gives min(20, max(0, earned − 23 − spent)); this is what lane C adds to the effective cap
- Types: `QuestTrial` and `QuestSummary {day|null, earnedUsd, rentUsd, ownUsd, giftsUsd, spentUsd, capRaiseUsd, trials ≤2, waiting, trying}`.
- `QuestFiles {forkling {dayOne?, timezone}, credits, proposals, projects {id, proposal?}, goals {today, now}}`.
- `questSummary(files, {ms})`. The "trying" line is the running trials' titles joined with "; ", else `waiting for Roman: <title>`, else the plain line of the step in progress, else `TRYING_SCOUTING` ("scouting ways to earn").

**Checking v5 files** (`v5-files.ts`):
- `V5_FILE_RULES` and `v5FileIssues(rel, text)`: the shape of every v5 file by its path. Lane H can add them to the qa fixture check.

### `@forkling/sim`

**Verbs** (`mind-plan.ts`):
- `MIND_VERBS` ends with `propose`; `VERB_MINUTES.propose` is `[30, 60]`.
- `verbsAvailable(c)`: `build` where `buildAvailable` is set, `propose` where `proposals` is set.
- `MindStep` gains optional `plain`, `proposal`, `kind: 'fieldnote'` and `query`.

**New `MindPlanContext` fields.** All are optional and absent while v5 is off; when every one is absent, the plan check is identical to v4.
- `proposals: ProposalsContext`, which is `{known[{id, title, state, answeredAt, romanCommented}], mapDue, proposedToday, mapToday}`.
  - `answeredAt` is when the proposal became `later`, by label or by the 7 days without one.
- `fieldnotes: FieldNotesContext`, which is `{publishedThisWeek, inWork, from: Set}`.
  - `from` holds the proposal ids, plus `ways` once the map exists.
- `hints: HintsContext`, which is `{waiting: Set<'hint:<id>'>, overdue: Set<'hint:<id>'>}`.
- `searchAvailable: boolean`.

**What `validateMindPlan` checks:**
- **propose on `ways`:** one a day, in its own slot.
- **propose on a new title:** 3 to 60 characters; refused while one waits or while `mapDue`; uses the one-a-day slot.
- **propose on an existing id or title:**
  - draft, returned and checked: a revision, which uses the slot.
  - waiting: a revision only once `romanCommented`.
  - later: a revision only 14 days after `answeredAt`.
  - trial, review and kept: Merge ends its own trial; no slot is used.
  - no, failed, dropped and ended: closed. checking: refused.
- **A field note** (a write with `kind`): its target is in `from`; one in work at a time; at most 2 in 7 days.
- **A reply to `hint:<id>`:** the hint must be waiting. It is not one of the 5 replies a day. Every overdue hint must be in the plan.
- **Other step fields:** `plain` is ≤60; a `proposal` must be known; a `query` only on a wander and only with `searchAvailable`.

**Prices** (`allowance.ts`):
- `PricedVerb` gains `propose`.
- `Prices` gains `propose` (160) and `fieldnote` (30).
- `PricedStep` gains `fieldnote`.
- The Sunday reset sets `propose` from the `propose` and `factcheck` calls, and `fieldnote` from the `fieldnote` and `notecheck` calls.

**The quest board** (`quest-board.ts`):
- `questBoardSpot(places)` gives `QuestBoardSpot {x, z, yaw, size}` or null.
  - It stands beside `workshop`, else `home`.
  - Its face looks +z, the way the doors do.
  - Its foot is `QUEST_BOARD_SIZE` (2.4 by 0.6 m).
- `onQuestBoard(spot, x, z, margin)`.

**The walking grid** (`body-world.ts`):
- `bodyWorldFor({..., questBoard?: boolean})` and `buildBodyWorld(seed, places, kit?, {questBoard?})`. The board's cells, with a 0.3 m margin, are not walkable.

**Stations** (`stations.ts`): `propose` goes to the desk, else Home.

### `apps/mind`

**Calls** (`src/llm.ts`):
- `CallKind` gains search, propose, factcheck, notecheck, actcheck, trialreview, scout, fieldnote, buildplan and buildreview.
- `V5_CALL_KINDS` lists them, and `LlmTool = 'web_search'`.
- `LlmRequest<T, K extends CallKind = CallKind>` gains `tools?`. With `K = 'search'` it allows only `['web_search']`. For any other `K`, and for the default, the field cannot be set.
- `LlmClient.complete<T, K>(request: LlmRequest<T, K>)` infers `K` from a literal `kind`.
- `effortFor` gives medium for scout, propose, trialreview, buildplan and buildreview.

**Money** (`src/budget.ts`):
- `ModelId` gains `'claude-opus-5-5'`.
- `PRICES` gets Opus at $4 in, $20 out, $0.40 cache read and $5 cache write. This is to be confirmed by lane C against the current price list before the release.
- `SEARCH_USD = 0.01`.
- `Usage.searches?`. `costUsd` does not add searches yet; that is lane C's.

**Issues** (`src/issues-types.ts`, types only):
- `IssueClient {openIssue, lockIssue, readIssue, comment, pinned('ledger' | 'hints')}`. It has no function that sets a label.
- `IssueState {number, open, locked, labels: IssueLabel[], comments: IssueComment[]}`.
- `IssueLabel {name, by, byOwner, at}` and `IssueComment {id, authorAssociation, at, updatedAt, body}`.
- `AuthorAssociation`, `IssueKind` (`proposal | act`) and `AnswerLabel`.
- `FORKLING_MARK = '<!-- forkling -->'` and `MERGE_WRITES = 'Merge (an AI) writes:'`.
- Lane B writes the real client in `src/issues.ts`, against this type.

**Readers** (`src/world.ts`):
- `V5_PATHS` holds the file paths.
- `readProposals`, `readProposalCheck(dir, id)`, `readActs`, `readPowers`, `readWays`, `readFieldNotes`, `readHints`, `readSearchDay(dir, date)` and `readAudience`.
- A missing file reads as empty or null.
- A JSON file that does not fit is an error naming it. A front-matter file that does not fit is left out.
- None of them is in `readWorld`.

**Writers** (`src/tick/write.ts`):
- `writeProposal`, `writeProposalCheck`, `writeAct`, `writePowers`, `writeWays`, `writeFieldNote`, `writeHints`, `writeSearchDay` and `writeAudience`. Each returns whether the file changed.
- Nothing calls them yet.

**Pull requests:**
- `validate-pr` passes `projects/<id>/PLAN.md` and `REVIEW.md` (up to 64 KB) in a person's pull request.
- It refuses every v5 path, and a test pins that.

**Template:** `proposals/`, `acts/`, `outbox/`, `quest/` and `fieldnotes/` are in `templates/forkling-world/`.

**Cat pack:** `mindPoses.propose = mind_write`.

### The `dayOne` rule (lanes E, F and H)

The quest board stands, and blocks the body's grid, exactly when `forkling.dayOne` is set. The mind does not use the config switch for this.
- `tick/create.ts` and `replay.ts` already pass `questBoard: forkling.dayOne !== undefined`.
- **Lane E:** the viewer and `apps/qa/src/world/walk.ts` pass the same condition from `forkling.json`, and draw the board at `questBoardSpot(places)`. Use the places the body walks: `starterPlaces()` when there are none.
- **Lane F and lane H:** `dayOne` is written only by `migrate-fresh` and by a fast-forward run (its first day). The live Merge and every golden test have no `dayOne`, so their grid is unchanged.

### The sample worlds

There are three: `test/fixtures/v5/day-1/`, `day-7/` and `day-20/`. Each holds:
- `world/`: a whole world on the template, with `mind/config.json` set to v5 on.
- `now.json`: its `quest` equals `questSummary` of the world at the clock.
- `sample.json`: `{clock, about}`.

Load them from a test in `apps/<app>/test/` like this:

```ts
import { SAMPLE_WORLDS, sampleWorldDir, sampleNow, sampleClock, samplesRoot } from '../../../test/fixtures/v5/samples.ts'
```

- The loader is Node only. Never write into a sample: copy it first.
- `test/v5-samples.test.ts` checks every file against the schemas.
- What each one holds:
  - **day 1:** the fresh start; the map is due; a wander with a search is in progress.
  - **day 7:** one trial (`pocket-jam-entry`, project `pocket-toy`), one waiting proposal (`tiny-prints`), and a map with a `no` and a `not-now` row.
  - **day 20:** two trials, five proposals (trial, trial, no, later, returned), a published field note, the big work `tide-atlas` (with `PLAN.md` and `REVIEW.md`), $31 earned and a $5 gift, two answered hints, one `fake` power, the audience file and a tip link.

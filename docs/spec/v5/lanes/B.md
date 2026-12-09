# Lane B: proposals

Lane B builds the propose step, the fact check and second reader, the issue queue, trials, the scouting day and its map, field notes, Roman's hints and the purpose in the prompts. It also owns the wiring: `tick.ts`, `tick/context.ts`, `tick/create.ts`, `serve.ts` and the prompt files.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 2a. Seams: the v5 deps, the registries, the prompt blocks, the decide answer | `claude/v5-B-seams` | #516 | merged |
| 1. The issue client | `claude/v5-B-issues` | #521 | merged |
| 2. Proposal states and the plan context | `claude/v5-B-states` | #535 | merged |
| 3. The propose step and the map | | | |
| 4. The fact check and the second reader | | | |
| 5. The issue queue | | | |
| 6. Trials | | | |
| 7. Field notes | | | |
| 8. Roman's hints | | | |
| 9. The purpose in the system prompt | `claude/v5-B-purpose` | | open, Roman reviews the purpose |

Slice 2a went first because lanes A, C and F wait on its seams.

## How other lanes hand in lines

Everything is in `apps/mind/src/tick/v5-seams.ts`. It runs only while `mind/config.json` has `v5.on` true.

- **A tick step:** `{module, function, list: 'V5_INTAKE' | 'V5_WORK', position}`. `V5_INTAKE` runs before `route`, with code only: labels, comments, check results, hints, the ledger, act states. `V5_WORK` runs after `replyStep`: it does the work of a step that landed.
- **A system prompt block:** `{title, lines}`, built from `{deps, dir}`. It goes after the verbs and "Things you can do". It must not change from tick to tick.
- **A decide/morning prompt block:** `{tag, lines, source?, note?}`, built from the `Tick`. It goes after the visits. Set `source` for text from outside: every line is then defanged inside `<data source="tag">`.
- **Deps** on `TickDeps`: `issues`, `pageReader`, `search` and `adapters`. `search` and `adapters` have placeholder types in `v5-seams.ts` (`SearchSource`, `AdapterSeam`). Lane B swaps in lane A's and lane C's types when they land.

## The decide answer

While v5 is on, the decide and morning calls ask for `DecisionV5`. Each step then also has `plain`, `proposal`, `kind` and `query`, each nullable. `planStepFrom` copies them into the plan step, and `startStep` copies `plain` into the intention. While v5 is off, the answer is `Decision`, word for word.

## Gates before v5 goes on

- v5 must not go on before the fact check (#545) and lane C's actcheck (#530) are merged. The purpose prompt tells Merge that the second reader checks every proposal and act, and that has to be true first.
- The issue client's safety fixes (#554) must be merged first too, because the queue, hints and trials post through it.

## Needs from other lanes

- Lane S (asked through the coordinator): `Proposal.comments` (Roman's own comments from the issue, data for Merge) and `MindState.quest` (`polledAt`, `checkDay`, `checkFetches`). Until `comments` exists, `romanCommented` is always false, so a waiting proposal cannot be revised yet.

- Lane A: the exact type names for `SearchSource`, `Resolver`, `FetcherOptions.open` and `readFullText`, and the lines for `serve.ts` (`FORKLING_PUBLIC_ADDRESSES`).
- Lane C: the `Adapter` type.

## Chosen by lane B

- **The purpose, after the review of #550:**
  - Each granted power is said as it stands: "granted to you for a trial", or "granted to you and kept by Roman after its trial".
  - Its acts either wait for Roman's yes, or, for an adapter in `actsWithoutAsking`, "Roman lets its acts go without asking him each time; code sends them".
  - The propose verb's map line says "the ways you found that could pay you, where each is, what it allows and what it would need from Roman". It does not say "places", because places are Merge's rooms in this prompt.
  - The purpose paragraph is unchanged until Roman answers.
- **Lane F's lines (slice 9):**
  - `proposals/quest-day.ts`, in `V5_USER_BLOCKS`, for the decide and morning calls only:
    - "It is day N." from `dayNumber(forkling.dayOne, today)`;
    - when `goals.long.project` is set: "Your big work is <name> (id <id>). On a day when the rent has no next step, it is the next step." The name comes from the project, otherwise the id.
  - In the morning, the newest note in `mind/reviews/` if it is at most 4 days old:
    - a `## What you noted at your last review (<date>)` heading (`UserBlock.heading`, new);
    - the note as a data block, cut to 150 words;
    - "This is your own note to yourself, written hard on purpose."
  - The system prompt's `plain` line is lane F's wording, followed by a line for `proposal`.

- The registries live in `tick/v5-seams.ts` rather than inline in `tick.ts`. `tick.ts` calls `runV5(t, V5_INTAKE)` and `runV5(t, V5_WORK)`.
- A user block's tag is lowercase letters and dashes, at most 40 characters. A block with any other tag, or with no lines, is left out.
- The fact check's reader is `FullPageReader` in `proposals/reader.ts`, with `fakePageReader` for tests. A failed read is a result, not an exception.
- `think.ts` is changed only to pick the decide schema and to add the user blocks.
- The issue client posts with the API version `2022-11-28`, the same as `builds/github.ts`. It reads at most 100 pages of 100 events or comments per issue. Who set a label is the actor of the last `labeled` event for that name, and the owner is the repo's owner login, compared case-insensitively.
- `ownerComments` and `ownerLabels` in `issues.ts` are the one filter for decided 2.1 and 2.2. A comment by the owner that carries the mark is the server's own and is left out.
- `pinned()` finds the oldest open issue with the label `ledger` or `hints`. If there is none, it opens one with that label and locks it. The bodies of these two issues are in `issues.ts`.
- `openIssue` refuses at run time any kind other than `proposal` or `act`. The type already does, but this way an answer label cannot reach GitHub as a kind.
- The quest's files are read once per tick into `t.quest` (null while v5 is off). Steps change them and queue `t.v5Writes`, and `runTick` writes those after `writeWorld`, never in a dry run. A quest file that does not fit is a note in the tick log, and the tick goes on.
- The day's slots (one proposal and one map revision a day) are counted from the propose steps started today and from the files (a draft or a map written today), whichever is more. This needs no new state.
- `searchAvailable` is true when `deps.search` is set and fewer than 20 searches are in today's search file. Lane A may narrow it ("search is off").
- The loop passes its clock to the tick as `deps.clock`. The quest prefixes (`proposals/`, `quest/`, `fieldnotes/`, `acts/`, `outbox/`) count as something Merge made, for the loop's quick commit.
- With v5 on, the system prompt drops "nobody gives you goals". It adds "## Your purpose" after "Your world", the `propose` verb, a field-note sentence on `write`, a hint sentence on `reply`, and a line about the plain line. Then come two blocks: "What stays closed" (spec section 5, word for word, tested against the spec file) and the three lists of spec 4.2. An adapter "exists" when the engine has it in `deps.adapters`. A power is granted while `mind/powers.json` holds it in `trial` or `kept`. Lane A's line for a wander's `query` is not in it yet.
- `serve.ts` makes the client when `GITHUB_TOKEN` and the repo are known. A repo name it cannot use turns issues off with a line in the log and does not stop the server. Nothing calls the client while v5 is off.

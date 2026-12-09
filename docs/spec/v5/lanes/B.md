# Lane B: proposals

Lane B builds the propose step, the fact check and second reader, the issue queue, trials, the scouting day and its map, field notes, Roman's hints and the purpose in the prompts. It also owns the wiring: `tick.ts`, `tick/context.ts`, `tick/create.ts`, `serve.ts` and the prompt files.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 2a. Seams: the v5 deps, the registries, the prompt blocks, the decide answer | `claude/v5-B-seams` | #516 | merged |
| 1. The issue client | `claude/v5-B-issues` | #521 | merged before its safety review |
| 1b. The issue client: safety review fixes | `claude/v5-B-issues-safety` | #554 | open, safety review |
| 2. Proposal states and the plan context | `claude/v5-B-states` | #535 | merged |
| 3. The propose step and the map | `claude/v5-B-propose` | #543 | blocked by review, fixing |
| 4. The fact check and the second reader | `claude/v5-B-check` | #545 | blocked by review, fixing |
| 5. The issue queue | `claude/v5-B-queue` | #542 | blocked by review, fixing |
| 6. Trials and the day-30 review | `claude/v5-B-trials` | #547 | blocked by review, fixing |
| 7. Field notes | `claude/v5-B-fieldnotes` | #548 | blocked by review, fixing |
| 8. Roman's hints | `claude/v5-B-hints` | #549 | blocked by review, fixing |
| 9. The purpose in the system prompt | `claude/v5-B-purpose` | #550 | passed safety; waits for Roman's wording |

Every lane B PR that touches issues, proposal states, a fetch or prompt text is merged by the coordinator after its review, never by the lane.

Slice 2a went first because lanes A, C and F wait on its seams.

## How other lanes hand in lines

Everything is in `apps/mind/src/tick/v5-seams.ts`. It runs only while `mind/config.json` has `v5.on` true.

- **A tick step:** `{module, function, list: 'V5_INTAKE' | 'V5_WORK', position}`. `V5_INTAKE` runs before `route`, with code only: labels, comments, check results, hints, the ledger, act states. `V5_WORK` runs after `replyStep`: it does the work of a step that landed.
- **A system prompt block:** `{title, lines}`, built from `{deps, dir}`. It goes after the verbs and "Things you can do". It must not change from tick to tick.
- **A decide/morning prompt block:** `{tag, lines, source?, note?}`, built from the `Tick`. It goes after the visits. Set `source` for text from outside: every line is then defanged inside `<data source="tag">`.
- **Deps** on `TickDeps`: `issues`, `pageReader`, `search` and `adapters`. `search` and `adapters` have placeholder types in `v5-seams.ts` (`SearchSource`, `AdapterSeam`). Lane B swaps in lane A's and lane C's types when they land.

## The decide answer

While v5 is on, the decide and morning calls ask for `DecisionV5`. Each step then also has `plain`, `proposal`, `kind` and `query`, each nullable. `planStepFrom` copies them into the plan step, and `startStep` copies `plain` into the intention. While v5 is off, the answer is `Decision`, word for word.

## Needs from other lanes

- Lane S (asked through the coordinator): `Proposal.comments` (Roman's own comments from the issue, data for Merge) and `MindState.quest` (`polledAt`, `checkDay`, `checkFetches`). Until `comments` exists, `romanCommented` is always false, so a waiting proposal cannot be revised yet.

- Lane A: the exact type names for `SearchSource`, `Resolver`, `FetcherOptions.open` and `readFullText`, and the lines for `serve.ts` (`FORKLING_PUBLIC_ADDRESSES`).
- Lane C: the `Adapter` type.

## Chosen by lane B

- **The issue client after its safety reviews (#554).**
  - **Bodies are built from parts by `bodyOf`:** the first line is `MERGE_WRITES`, then a blank line, then the parts from line 3 on, then the mark, with an optional hidden marker (`[a-z]+:[a-z0-9:-]{1,80}`, such as `proposal:<id>:<hash>` or `re:<comment id>-<epoch ms>`). A marker that does not fit throws. `markedBody(text)` is `bodyOf([{ text }])`.
    - `{ text }` is plain text, never Markdown (`defangPosted`): invisible characters are shown as `<U+XXXX>` (`showInvisible`, the one helper); a zero-width joiner goes after every `@` and `#`, inside every `GH-`, and after `github.com/` in links to issues, pull requests, commits and discussions (GitHub's filters run on the rendered text, where backslashes are gone); then every ASCII punctuation character is backslash-escaped, except `&`, `<` and `>`, which become entities. No heading, list, link, image, definition, emphasis, table, fence, task list or hidden comment can form.
    - `{ code }` is shown raw in a fenced block (info string `text`) whose fence is longer than any backtick run inside, with invisible characters shown.
    - `{ fixed }` is posted as given, for code-written Markdown only (a heading, a list, lane C's hash line). It may hold only letters, digits, spaces, newlines and `` # - ` . , : ( ) $ % ``, with no `#` before a digit, no `GH-` and no three backticks; `bodyOf` throws otherwise. **Never put model, web or visitor text in a `fixed` part**: only code constants, ids, numbers, dates and hashes. Lane C's act hash line goes on line 3 as a `fixed` part, byte for byte.
  - **`bodyProblem`** checks the assembled body: fences closed; outside them every ASCII punctuation character escaped, part of `&amp;`, `&lt;` or `&gt;`, or one a fixed part may hold; no invisible character but the defang's joiners; and, with the escapes removed as GitHub renders it, no mention, no `#n`, no `GH-n` and no GitHub reference URL.
  - Titles are plain text on GitHub: `defangTitle` adds only the joiners and shows invisible characters.
  - Invisible: `\p{Cf}`, `\p{Cc}` (but newline and tab), `\p{Zl}`, `\p{Zp}`, U+034F, U+115F, U+1160, U+3164, U+FFA0, the variation selectors and the Unicode tags.
  - **Posting limit:** the day's count is rebuilt from GitHub on the first post of each Stockholm day (local midnight taken at midnight itself, so the days the clocks change are right), from the owner's marked issues and comments made since then. Posts are counted one at a time, so calls during the rebuild wait for it. Past the limit the client throws `PostingLimitReached` and posts nothing. A rate-limit wait is checked before the count.
  - **Reading:**
    - Every request has a 30-second timeout.
    - A list longer than 100 pages throws instead of being read in part.
    - `readIssue` also gives `author` (`user.login`) and `body`, exactly as GitHub has them now.
    - Only answer labels must agree between the events and the list.
  - **`pinned`** adopts only an issue whose author's login is the repo owner's. It runs one lookup at a time per pinned issue.
  - **`ownerComments`** also drops quotes inside list items.
- `ownerComments` drops quoted lines (`>`), comments carrying `MERGE_WRITES` or the mark, and comments left empty. GitHub's page on quoting does not say whether "Quote reply" copies the hidden mark, so both rules hold.
- At most 10 issues and 40 comments a local day (Europe/Stockholm) on the injected clock. The count is in the client, and the callers keep their own limits on disk.
- On 403 or 429 it waits for `retry-after` (seconds), or until `x-ratelimit-reset` (epoch seconds) when `x-ratelimit-remaining` is 0. Otherwise it waits a minute, doubling to an hour. It never follows a redirect.
- Every answer is parsed with Zod, and an answer that does not fit throws ("no answer yet").
- `readIssue` replays `labeled` and `unlabeled` in order over every page and must agree with the issue's labels. A pull request throws.
- `pinned` searches `state=all` and adopts only an issue the owner opened with a marked body. It reopens a closed one (`PATCH state: open`), locks an unlocked one, and never opens a second.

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
- `serve.ts` makes the client when `GITHUB_TOKEN` and the repo are known. A repo name it cannot use turns issues off with a line in the log and does not stop the server. Nothing calls the client while v5 is off.

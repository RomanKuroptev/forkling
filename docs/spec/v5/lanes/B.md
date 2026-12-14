# Lane B: proposals

Lane B builds the propose step, the fact check and second reader, the issue queue, trials, the scouting day and its map, field notes, Roman's hints and the purpose in the prompts. It also owns the wiring: `tick.ts`, `tick/context.ts`, `tick/create.ts`, `serve.ts` and the prompt files.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 2a. Seams: the v5 deps, the registries, the prompt blocks, the decide answer | `claude/v5-B-seams` | #516 | merged |
| 1. The issue client | `claude/v5-B-issues` | #521 | merged before its safety review |
| 1b. The issue client: safety review fixes | `claude/v5-B-issues-safety` | #554 | merged |
| 1c. Schema fields for the reviews | `claude/v5-B-schema` | #557 | merged |
| 2. Proposal states and the plan context | `claude/v5-B-states` | #535 | merged |
| 3. The propose step and the map | `claude/v5-B-propose` | #543 | merged |
| 4. The fact check and the second reader | `claude/v5-B-check` | #545 | merged |
| 5. The issue queue | `claude/v5-B-queue` | #542 | blocked by review, fixing |
| 6. Trials and the day-30 review | `claude/v5-B-trials` | #547 | blocked by review, fixing |
| 7. Field notes | `claude/v5-B-fieldnotes` | #548 | blocked by review, fixing |
| 8. Roman's hints | `claude/v5-B-hints` | #549 | blocked by review, fixing |
| 9. The purpose in the system prompt | `claude/v5-B-purpose` | #550 | passed safety; the real-call simulated runs run on this branch |
| 10. The act's second reader (actcheck) and act drafts | `claude/v5-B-actcheck` | #588 | merged |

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

## Gates before v5 goes on

- v5 must not go on before the fact check (#545) and lane C's actcheck (#530) are merged. The purpose prompt tells Merge that the second reader checks every proposal and act, and that has to be true first.
- The issue client's safety fixes (#554) must be merged first too, because the queue, hints and trials post through it.
- The field note step with its second reader (#548) and hints reaching the decide prompt (#549) must be merged too: the system prompt (#550) already describes both (the `write` verb's field note and the `reply` verb's `hint:<id>`).

## Needs from other lanes

- Lane S (asked through the coordinator): `Proposal.comments` (Roman's own comments from the issue, data for Merge) and `MindState.quest` (`polledAt`, `checkDay`, `checkFetches`). Until `comments` exists, `romanCommented` is always false, so a waiting proposal cannot be revised yet.

- Lane A: the exact type names for `SearchSource`, `Resolver`, `FetcherOptions.open` and `readFullText`, and the lines for `serve.ts` (`FORKLING_PUBLIC_ADDRESSES`).
- Lane C: the `Adapter` type.

## Rules for wiring lane C's acts (from the acts safety review; requirements)

1. `readIssue` returns `body` exactly as GitHub has it now, and `author`. Without the body no act can send: lane C fails closed.
2. `Proposal.granted` is never written from model output, and is dropped from anything parsed from the propose call. It is written only in the same write that moves a proposal to `trial` on the owner's yes, and never changed after.
3. `syncPowersStep` runs before `runActQueue` on every poll in which the queue runs, asleep included.
4. The act queue runs only after `readWorld` (the engine's stop) succeeded in the same poll, and only from the server loop. It never runs from the Actions tick, `mind:local` or a second process.
5. `deps.adapters` is `{}` in production. `fakeAdapter` is used only in tests and the fast-forward.
6. `recoverActs` is called at start, and what it changed is committed before the first tick.
7. The queue's `commit` pushes and throws on any push failure. A conflict on `acts/` is never resolved by ours, theirs or a force push.
8. The actcheck reader is Sonnet from `modelFor('actcheck')`, with no fallback, no tools, the neutral system prompt (not Merge's), and everything in data blocks. A non-empty `unreadable` list, or a missing or unparseable verdict, is a return. It returns `null` only when no call was made.
9. Error text from the issue client, `commit` or an adapter is never logged where a token could show.

## The actcheck and act drafts (slice 10)

- `proposals/actcheck.ts` `actCheckReader(t)` replaces lane C's stub in `acts/step.ts` (still wrapped by `guardedReader`). The call is `t.ask('actcheck', modelFor('actcheck'), …, { system: ACTCHECK_SYSTEM })`, so it is estimated, booked and journalled. The prompt is C.md's with two more items in its return list, by the coordinator's decision of 13 December: "it states as fact something the trial's checked facts below do not support" and "it asks anyone for money". The trial's checked facts (fact check `yes`, hash still matching, with URL and quote) go in as a data block with `QUOTE_RULE`; a proposal file that does not read makes the reader return null (the act waits). Golden `v5-actcheck.txt`. A file that is not UTF-8 text, or does not fit the 40,000 characters shown, returns the act before any call ("a file could not be shown to it as text"); a binary-file adapter therefore never passes until that changes. `null` is returned only when `t.ask` made no call (asleep, dry run, the credit wait, no key, prompt too long, the budget); a call that was made and failed throws; a refusal, a cut-off or a garbled answer is a `return`; a non-empty `unreadable` is a `return`.
- Who sees an act is the queue's own rule, `asksFirstIn(dir, today)` in `acts/queue.ts` (one function, used by the queue and by lane B), asked per adapter. The act line's last sentence: all ask, "Roman sees it before anything is sent."; none ask, "It is checked before it is sent; Roman has said this adapter may go without asking him each time." ("these adapters" for more than one); mixed, "Roman sees it before anything is sent, except through <ids>: an act through that adapter is checked and then sent without asking him each time, as he allowed." The drafted message to Merge uses the act's own adapter: "A second reader and then Roman see it before anything is sent." or "A second reader checks it, and then it is sent without Roman's yes each time, as he allowed for this adapter; its issue is the record." Past the trial's end day an adapter asks again (#576).
- **Never beside web text or a note (the coordinator's decision, 13 December):** a step whose prompt carries web text or a visitor's note is never offered `act`, as a call that reads web text or notes never has an act. `actOffer` returns nothing for a write that read on a trip, a sketch inspired by a visitor's note, and any step whose user prompt has a `<data` block. In practice a sketch is offered an act only when it has no souvenirs, manuals, dweets, meme sources or remix in its prompt.
- Code's own checks of a draft before `draftAct` (`landActDraft`), in order, before the disk is touched: every path must pass `madePathProblem` (the rule `readMadeFile` uses: plain, under `ACT_FILE_ROOTS`), with one refusal for any that does not ("an act carries only files under projects/, works/, art/, fieldnotes/ or notebook/"), so the refusal tells nothing about files outside the world. Then a file not on disk yet (each part looked at with `lstat`, no link followed) is refused with "<path> is not in my world yet; an act can carry it once it is", told to Merge so it learns the order. Then the AI floor: every target text must say plainly that an AI made it ("an AI", "AI-made/written/generated", "made/written/generated by (an) AI", "artificial intelligence") with no denial in it ("not/no/never/without (an) AI", "AI-free"); only when no target has text does a file count, read through `readMadeFile` (regular file, no link, 1 MB at most), with HTML comments taken out. The second reader's list checks the same, as a second line.
- One redraft rule: after a returned act, at most one new draft a local day per trial (`REDRAFT`, key `actdraft:<proposal>` in the quest tries, recorded on every draft written; checked in `actOffer` before the step is offered `act`), so a returned act cannot cost a Sonnet check on every step.
- "No call was made" is a flag `ask` sets where no request left (`sentNoRequest(attempt)`: prompt too long, no key, the budget; a dry run and the credit wait record no attempt at all), kept in memory so the tick log is unchanged. The actcheck reader and the hint reply use it, never the error text, so a client that throws a look-alike message after a paid call uses its try.
- `proposals/actdraft.ts`: `actOffer(t, step)` is code's check before the step's paid call (v5 on, a write or tinker step with `proposal`, the trial running, readable, dated and within the backstop, a granted adapter the engine has, no open act). Only then the step's prompt gets one line (`actOfferLine`, golden `v5-write-act.txt`) and its schema gets `act: ActDraftAnswer | null`; otherwise the call is what it was. `landActDraft` hands a draft to `draftAct` (code, no call) and tells Merge the act id or the refusal.
- Where: the write step (`noteStep`, not a field note) and a sketch (`makeSketch`, the first call only, not a repair). A full tinker goes to the build worker and a build session is lane F's: neither is offered an act yet. Files must already be on disk: what the step makes is written later, so an act carries earlier work.
- Notes for later (the safety check of #588):
  - `defang` breaks only ASCII `</data`; look-alike closers (fullwidth `＜/data＞`, a zero-width space inside) stay raw in every prompt. A model may read them as a close. Repo-wide, for lane A or F.
  - The token estimate is characters / 4 (`estimateTokens`); for CJK text it is low by up to four times, so a prompt full of it can pass the 100K check and the guard's estimate while costing more.
  - The actcheck call runs at effort `low` (`effortFor`); Sonnet's thinking cannot be switched off (`thinkingFor` only turns it off for Haiku), and it counts against `max_tokens` 1,500. A cut-off is told apart: the act fails with "returned by the second reader: its answer was cut off before a verdict" (a refusal: "it refused to read the act"), and the attempt carries `stop: cut_off` in the tick log. If cut-offs show up in the simulated week, raise the limit.
- Later options, to judge after the simulated week: (b) for a write, draft the act after the page is written, in the same tick before the act queue; (c) for a tinker, hold the draft until the work's pull request has merged (state across ticks).

## The budget journal wired into the tick (lane C's nine rules)

`claude/v5-B-journal` was parked: lane C took the wiring over and merged it in #571 (`claude/v5-C-journal-wiring`). C.md is where the nine rules are kept now; the list below is how lane B had wired them, kept as history. Lane C's nine rules (C.md, "Needs from other lanes") as wired, in order:
1. `readWorld` reads `brain/budget.json` and folds the journal into it (`foldBudgetJournal`) before anything else; `WorldFiles.budgetOnDisk` keeps the stored ledger. `readWorld` also reads `readMoney` (C.md's swap): `WorldFiles.credits` is `Money`.
2. `createTick` reads the config first, prunes once right after `readWorld` (a throw is a note, never fatal), and books the server's outside calls with `recordJournaled`. **The field is `Tick.budgetJournal`, not `Tick.journal`:** `journal` is already the day's journal page (context.ts), so C.md's name could not be used; the coordinator was told. It is `{ dir }` under v5 and null with v5 off, and also null in a dry run, which writes nothing.
3. `ask.ts`, `sleep.ts` and `wander.ts` book each paid call with `recordJournaled(t.budget, call, t.budgetJournal)` straight after it, before anything else.
4. `settleJobs` keeps `recordCall`.
5. `writeWorld` writes `brain/budget.json` before `mind/state.json`. Its `written` list keeps the old order, so the tick log reads as before.
6. `brain/budget.json` is also written when only `journalN` moved.
7. The prune runs after the writes, only when `brain/budget.json` was written (a throw is a note).
8. `serve.ts`'s notes ledger, `session-job.ts` and `complete.ts` read `readBudgetNow` (with the world's time zone), wrapped in `guardLedger(…, money)` as before; they keep `recordCall`.
9. Health reports `spend.journal` and its warning, first, from the tick's folded ledger.

Also: `ledgerStep` (`proposals/ledger-step.ts`, in `V5_INTAKE`) is `syncLedger`'s caller: one poll of the pinned ledger issue every 5 minutes (`MindState.quest.polls.ledger`), not in a dry run, not without an issue client; when it booked something the tick's money is read again; a failure is a note. With v5 off nothing changes: no journal file, no new keys, and the goldens are as before. Tests: `test/budget-journal-tick.test.ts` (a crash at each point from the call to the end of the tick, on the real `createTick`, `ask` and `writeWorld`: never counted less, never twice; the write order with a settled job; a full disk on an append stops every later call in the tick; health; v5 off) and `test/ledger-step.test.ts`.

## For lane D

- The site never renders a check's `review.romanPartMissing`, `review.unsupported` or the second reader's `why` (decided 10.9). `check.json` stays in the repo.
- The site never shows `Proposal.comments`.

## Chosen by lane B

- **A read page's lines, and the map said first (after the first run with real models, 14 December):**
  - Before, a page read on a trip that left no souvenir reached the scout and propose calls as an address and a title, with no words: the read call's page text was thrown away. Under v5 a trail now keeps a few of each read page's own lines (`TrailPage.lines`, optional; `pageLines` in `web/page-lines.ts`; `TripDeps.keepLines`, set by `wander` only when `v5.on`). With v5 off no trail gets the field.
  - The numbers: at most 6 lines of at most 300 characters (a quote's own limit), so 1,800 characters of a page at the most. Each is a whole line of the cleaned page, or whole sentences of a longer one, word for word. A line under 12 characters or 3 words is left out, as no quote could be copied from it. Up to 3 of the 6 are lines from anywhere on the page that speak of AI (a word filter in code), because that is the one quote the map asks of every page; the rest are the page's first lines.
  - `questSources` hands them over in the existing `<data source="pages">` block, defanged as every source. A page that was a search result and was then read becomes a `read` source: its own lines take the place of the search engine's words, which still never count as found. One call is shown at most 40,000 characters of read lines (`READ_LINES_ROOM`), the newest pages first. Worst case of the scout and propose prompts: about 43,000 tokens (33,000 before).
  - A quote the scout copies from a kept line is found by code in that line (`quoteInHeldLine`, with its rule on numbers at a line's edge), as a souvenir's words already were; any other quote is looked for on the page, and without the page it is "page not read". A proposal's facts are still all checked on their fetched pages.
  - When a read page comes with lines, the block's caption adds: "Of a page you read you have a few of its lines, not the whole page: what they do not say, the page may still say."
  - `mapDueWhy` (`state.ts`) is the one rule for "the map is due": missing (`first`) or older than the latest trial end (`trial-ended`). There is no age rule. The plan check, the propose step, the scout's first line and the new line in `<quest-day>` (decide and morning, `MAP_DUE_LINES`) all read it. A map file that did not read gives no line: it is never called "no map".
- **The purpose, after the review of #550:**
  - Each granted power is said as it stands: "granted to you for a trial", or "granted to you and kept by Roman after its trial".
  - Its acts either wait for Roman's yes, or, for an adapter in `actsWithoutAsking`, "Roman lets its acts go without asking him each time; code sends them".
  - The propose verb's map line says "the ways you found that could pay you, where each is, what it allows and what it would need from Roman". It does not say "places", because places are Merge's rooms in this prompt.
  - The no-way-to-earn test runs over the whole rendered v5 system prompt and the quest-day golden, with a wide list of words. One known hit is allowed by its exact words only: closed rule 2's "real-money prediction markets", which names a closed door, not a way.
  - The propose verb also says a proposal may ask Roman for another use of money earned beyond the rent (purpose line 3); it is the same proposal, no new mechanism.
  - The purpose is Roman's approved wording of 13 Dec 2026, six lines in `PURPOSE_LINES`, word for word (recorded in decided.md by #564); a test pins it and still checks that no way to earn is named.
- **Lane F's lines (slice 9):**
  - `proposals/quest-day.ts`, in `V5_USER_BLOCKS`, for the decide and morning calls only:
    - "It is day N." from `dayNumber(forkling.dayOne, today)`;
    - when `goals.long.project` is set: "Your big work is <name> (id <id>). On a day when the rent has no next step, it is the next step." The name comes from the project, otherwise the id.
  - In the morning, the newest note in `mind/reviews/` if it is at most 4 days old:
    - a `## What you noted at your last review (<date>)` heading (`UserBlock.heading`, new);
    - the note as a data block, cut to 150 words;
    - "This is your own note to yourself, written hard on purpose."
  - The system prompt's `plain` line is lane F's wording, followed by a line for `proposal`.
- **The issue client after its safety reviews (#554).**
  - **Bodies are built from parts by `bodyOf`:** the first line is `MERGE_WRITES`, then a blank line, then the parts from line 3 on, then the mark, with an optional hidden marker (`[a-z]+:[a-z0-9:-]{1,80}`, such as `proposal:<id>:<hash>` or `re:<comment id>-<epoch ms>`). A marker that does not fit throws. `markedBody(text)` is `bodyOf([{ text }])`.
    - `{ text }` is plain text, never Markdown (`defangPosted`): invisible characters are shown as `<U+XXXX>` (`showInvisible`, the one helper); a zero-width joiner goes after every `@` and `#`, inside every `GH-`, and after `github.com/` in links to issues, pull requests, commits and discussions (GitHub's filters run on the rendered text, where backslashes are gone); then every ASCII punctuation character is backslash-escaped, except `&`, `<` and `>`, which become entities. No heading, list, link, image, definition, emphasis, table, fence, task list or hidden comment can form.
    - `{ code }` is shown raw in a fenced block (info string `text`) whose fence is longer than any backtick run inside, with invisible characters shown.
    - `{ fixed }` is posted as given, for code-written Markdown only (a heading, a list, lane C's hash line). It may hold only letters, digits, spaces, newlines and `` # - ` . , : ( ) $ % ``, with no `#` before a digit, no `GH-` and no three backticks; `bodyOf` throws otherwise. **Never put model, web or visitor text in a `fixed` part**: only code constants, ids matching `^[a-z0-9-]+$`, numbers and hashes. A fixed line may not start with `---` or `===` (a setext underline would make a heading of the line above), and an invisible character in a fixed part throws at `bodyOf`. A text part followed by a fixed part gets a blank line between them. Lane C's act hash line goes on line 3 as a `fixed` part, byte for byte.
  - **`bodyProblem`** checks the assembled body: fences closed; outside them every ASCII punctuation character escaped, part of `&amp;`, `&lt;` or `&gt;`, or one a fixed part may hold; no invisible character but the defang's joiners (lone surrogates and the Mongolian variation selectors count as invisible); and, with the escapes removed as GitHub renders it, no mention, no `#n`, no `GH-n` and no GitHub reference URL. It also refuses a body that does not start with the prefix line and a blank line, a fence whose info string is not exactly `text`, more than one mark or marker, and anything after the final mark (and marker).
  - **`renderedText(body)`** gives what a reader sees outside the fences (escapes, entities, joiners and marks removed), for tests that check the words of a posted body; never compare raw bytes of a text part. Lane C's two reply assertions in `ledger.test.ts` use it (edited by lane B in #554, with the coordinator's go).
  - **Clamp before `bodyOf`:** escaped text grows up to about 5 times (entities, backslashes, joiners), so callers clamp model text to about 10,000 characters before building a body. `clampText` never splits a surrogate pair.
  - **`findByMarker(kind, marker)`** pages every issue the owner created, open and closed (a read past 100 pages or a failed read throws, never "not found"), and adopts only one with no `pull_request`, `author_association` `OWNER`, the owner's login (case-insensitive), a marked body and exactly that marker on its last line; one lookup at a time per marker. `readIssue` gives `authorIsOwner` (login and association).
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

- **After the second review of #543:**
  - Merge's copy of limit 1 (`CLOSED_FOR_NOW_FOR_MERGE`, in the propose and scout prompts, and in the system prompt with #550) is "No first contact: nothing is sent to anyone who did not open a front door to it." Its parenthesis would name ways to earn (spec section 0, test 2). This is the coordinator's default pending Roman. The second reader keeps the spec's full words.
  - A map page whose reader throws, or that ends on another site, is a page not read.
  - `opens` is checked for a human claim.
  - The quote line asks for at least 3 words.

- **After the second review of #545:**
  - What a paid call produced reaches disk at once (decided 16.6, 16.7): `writeV5Now` writes a v5 file mid-tick and queues it, and `writeV5` still reports it as written; `updateProposalNow` does the same for a proposal. The fact check writes its check file and the proposal's new state this way; propose writes the proposal, scout the map.
  - Every paid quest call books its try with `recordQuestTry`, which writes it at once through `writeQuestNow` (not in a dry run, never with v5 off), so a crash or a failed call is never repeated on the next tick. `writeQuestNow` is the only mid-tick write of mind state: it reads `mind/state.json` from disk, replaces only `quest`, and writes it with a temporary file and a rename, so no other field of the tick's mind (a booked job id, say, whose cost is still only in the in-memory budget) reaches the disk early. Propose and scout (`OPUS_TRIES`): an hour's wait after a try with nothing usable, at most 1 a day (decided 16.6); a usable answer clears it.
  - A quoted number is never cut short (`match.ts`): a quote ending in a digit is refused when the page goes on with one of `[.,' ]` and a digit, a scale word in any form (stems thousand, million, milliard, billion, trillion, miljon, miljard, tusen, lakh, crore with any letters after), a scale abbreviation standing alone (k, m, b, t, bn, tn, mn, mln, mio, mrd, md, mkr, mnkr, tkr, mdkr, msek, tsek), a range (a dash or `to`, an optional currency sign and a digit), or a `%` the quote lacks; a quote starting with a number is refused after a digit, a digit and one separator, a minus sign that is not a hyphen inside a word, or the start of a range (a digit and a dash). A date after a quoted year (`ends 2026` on `2026-12-09`) is refused too; that is accepted.
  - `writeQuestNow` removes a leftover `mind/state.json.tmp` before it writes. The world template has no `.gitignore` (`templates/forkling-world/`, not lane B's), so a `.tmp` left between a crash and the next write could be committed by a tick; whoever owns the template should add `*.tmp` to one.
  - The second reader gets one try in 24 hours. Two tries with no usable answer end a round: the proposal comes back without using a check. The third such round closes it as `failed`. A revision clears neither the round's tries nor the day's count.
  - A match ending (or starting) in a digit does not stand on its own when the page goes on with `.` or `,` and a digit: "$0" is not "$0.50", nor "$5" "$5,000".
  - "Today's check fetches are used up" is said once a local day.
  - `MindState.quest.polls` holds at most 10 entries, so polls are never keyed per proposal (flagged for #547's `trialpost:<id>`).
- **After the review of #545:**
  - The second reader runs with its own system prompt (`Ask`'s `system` option), not as Merge.
  - Its try is booked in `MindState.quest.tries` before the call. An unusable answer (refused, cut off, unparsed, a verdict missing for a fact) is tried once more an hour later. After that the proposal comes back without using a check.
  - The main fact passes only on `yes` with `mainClaimChecked`.
  - A match must stand on its own (no letter or digit next to it) and is at least 3 words. The excerpt always holds the quote. A page that ends on another host fails its fact.
  - The day's fetches are booked when a job starts. When too few are left the check waits for the next day; that is not a read error. The retry of an unreadable page is a try in `MindState.quest`, not a phrase in the history.
  - History and stream reasons are code's own words. The check file carries `hash`.
  - The check file is in the public repo and may hold the second reader's remarks on tax and payment (`romanPartMissing`, `unsupported`). The site must not show them (decided 10.9); flagged for lane D.

- **After the review of #543:**
  - What a call may cite comes in this order: souvenirs first, newest first, then search results (at most 40), then pages only read; 60 in all, 3 lines each. A fact souvenir gives its evidence, never its paraphrase, and an image gives nothing.
  - The propose and scout prompts quote the limits from `proposals/rules.ts` (spec section 5 and section 0 test 5, tested word for word against the spec).
  - Why a proposal came back and Roman's comments (the last 5, at most 600 characters each) are data blocks.
  - On the map: pay is "unknown" without its page, a row that claims to be human is dropped, and a rejected way stays.
  - The map's page reads count against the day's 15 in `MindState.quest`. Propose, scout and the other quest calls never set `lastThinkAt` or `thinkFailedAt`.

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
- With v5 on, the system prompt drops "nobody gives you goals". It adds "## Your purpose" after "Your world", the `propose` verb, a field-note sentence on `write`, a hint sentence on `reply`, and a line about the plain line. Then come two blocks: "What stays closed" (spec section 5 word for word, tested against the spec file, except rule 1: it is Merge's copy, `CLOSED_FOR_NOW_FOR_MERGE[0]`, "No first contact: nothing is sent to anyone who did not open a front door to it.", without the parenthesis whose examples would name ways to earn; both come from `proposals/rules.ts`, the review of #550) and the three lists of spec 4.2. An adapter "exists" when the engine has it in `deps.adapters`. A power is granted while `mind/powers.json` holds it in `trial` or `kept`. Lane A's line for a wander's `query` is not in it yet.
- What a propose or scout call may cite: the pages behind its souvenirs, the search results of the last 3 days and the pages read on trips in the last 3 days, newest first, at most 60. A fact or a map row at any other address is left out, with a note. A proposal whose main claim cites one is not written.
- A new proposal's id is the slug of its title, with `-2`, `-3` and so on when the id is taken. An id is never reused.
- The map's "allows AI" quote is first matched against what Merge already holds (a souvenir, or a search result's cited line). Only otherwise is the page fetched, through the fact check's reader, at most 5 pages per map. A page that is not read gives `found: null` ("page not read").
- A `needs` entry that is not a known adapter is left out of `needs`, and Merge is told why. Until lane C's adapters land, the only adapters are those in `deps.adapters`.
- Merge ending its own trial (a propose step on a running trial's id) needs no call: the state becomes `ended`, and the step's reason is the `endReason`.
- The fact check reads the pages in a job in this process, outside the tick, and keeps the result in memory until a tick takes it. A restart starts the job again. The day's 15 check fetches are counted in the process too, until `MindState.quest` exists. The second reader then runs in a tick, through the budget guard, only while Merge is awake. If Sonnet cannot be afforded, it waits without a call or a note.
- An unreadable main page is tried again 3 hours later. A second failure sends the proposal back without using a check. Only the three reasons of decided 3.2.2 send a proposal back. The second reader's `verdict` itself is shown to Roman, not acted on.
- `checks` goes up when a check reaches a verdict. A proposal that comes back on its third check is `failed`.
- `serve.ts` makes the client when `GITHUB_TOKEN` and the repo are known. A repo name it cannot use turns issues off with a line in the log and does not stop the server. Nothing calls the client while v5 is off.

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
- The queue polls every 5 minutes of the loop's clock, and the time of the last poll is kept in `MindState.quest.polls`. It also polls when the clock went back, and when a 7-day limit is due, so the limit never falls on a label it has not read. It runs before the 7-day clock.
- **After the reviews of #542:**
  - The body is built by `bodyOf`: code's own lines are `fixed` parts (code constants, ids, numbers and hashes only), and everything a model, a page or the second reader wrote (the title, the four parts, each claim with its page and quote, the second reader's remarks, read errors) is a code part, shown raw in a fence.
  - Line 3 of every post of a proposal (the issue body or a revision's comment) is code's hash line: "The proposal text has the sha256 `<hash>`." It is worded unlike lane C's act line on purpose.
  - The body says on line 4, directly under the hash line, and again in the answer line, what a yes does: "A `yes` starts a 30-day trial and grants: <needs> (or: no powers)."
  - `no` beats `later` beats `yes`, and `dropped` beats `kept`, whatever the order. An owner `no` that is on the issue now counts whenever it was set (the second review of #542): the issue of every proposal that has one and is not closed (`no`, `failed`, `dropped`, `ended`) is read, and outside `waiting`, `review` and a running trial a `no` closes the proposal. A `yes` or `kept` binds only the version Roman saw; a `no` or `later` is taken on any version.
  - **Sending** needs a check file whose `hash` is the proposal's current hash and code's own outcome of it (`checkOutcome`) to pass. A proposal code passed is always sent: the second reader's `return` alone never holds it back; it is listed at the top of the issue ("The second reader would send this back…", its reasons as a code part). The outcome fails when the main quote was not found or its page not read, when the main claim is not `yes` with `mainClaimChecked`, or when a rule closed for good is broken. A proposal is never sent after a `no`, nor within 14 local days of a `later`.
  - **The issue:**
    - The body carries the hidden marker `proposal:<id>:<first 16 of the hash>`.
    - `findByMarker` reads every issue the owner created, open and closed, every page, whatever its labels now, and adopts only one with no pull request, GitHub's `OWNER` association, the owner's login, a marked body and exactly that marker. A read cut short or failed throws, never "not found". One lookup at a time per marker.
    - `PostingLimitReached` means not posted yet: the proposal stays `checked` and goes at a later poll.
    - No server code path sets or removes a label (a test reads every source file for a label endpoint or `DELETE`).
    - The proposal file is written with `issue`, `state: waiting` and `sentHash` the moment the issue exists (`updateProposalNow`, so not in a dry run and in the tick log), before the lock. A failed lock is retried at the next poll.
    - A closed issue is never adopted, and a revision is never commented onto a closed issue: the proposal stays `checked` with a note. An issue closed by the owner (`readIssue`'s `closedBy`: the actor of its newest `closed` event that no commit made, compared with the owner like a label's; a close by a commit is never Roman's, since the server pushes as the owner's account) counts as `no` for a proposal that has an issue and is neither closed nor a running trial (waiting, later, draft, checking, returned, checked), unless an owner `yes` is newer than the close (the coordinator's final rule on #542). Closed by anyone else it changes nothing and is noted; under a running trial it changes nothing (Roman uses `dropped`). The issue's "For Roman" block says so: "Label `yes`, `no` or `later`. Closing the issue counts as `no`."
    - A revision reads its issue first: it is refused while the issue carries an owner `no`, and a comment of the owner's account that already carries this version's marker is adopted instead of posting again.
    - A `yes` set after the 7-day clock made the proposal `later` gets one code-written comment (marker `late:<id>:<ms of the label>`, looked for before posting) saying it came after the proposal ended and to set `yes` again on the new version.
  - **An answer** is applied only when:
    - the owner opened the issue (`readIssue`'s `authorIsOwner`: the owner's login and GitHub's `OWNER`), and it carries the `proposal` label;
    - the newest post of this proposal (the body, or a marked comment of the owner's account with its marker) has on line 3 exactly the hash line of `sentHash`;
    - the proposal's current hash equals `sentHash`.
    A stranger's issue is never read, whatever it carries.
  - **A yes** writes `granted` (lane C's field) from the needs of the version Roman saw, once, in the same write that starts the trial; a later answer never changes it, and nothing parsed from a model ever sets it.
  - **A failure:** one issue that cannot be read is a note, and the rest are read. The mark is per proposal (`QuestState.unread`, the second review of #542): that proposal's 7-day clock waits and it is not sent; every other proposal goes on. While a limit is due the issue is read again at most once a minute (`polls['queue:due']`, on disk), and on a tick that does not read, a due proposal counts as unread. A trial in `review` ends anyway once twice the limit has passed since its review (the third review of #547).
  - **A yes binds by GitHub's times** (the third review of #542): a `yes` or `kept` counts only when its label event is later than GitHub's time of the newest owner post of this proposal (`newestPost`: the issue's `createdAt` for the body, the comment's for a comment; no time, no yes). No server clock is in that comparison, so a yes set on v1 while v2 is being posted never binds v2.
  - **A waiting proposal whose issue cannot be read** for 14 days in a row, for any reason (a network failure or 5xx counts here), fails with "its issue could not be read for 14 days" (`polls['unread:<id>']`; a read that goes through ends the count). Running trials keep their own rules. The gone and unread counts of a proposal are forgotten once it is closed, however it closed.
  - **A re-send of an unchanged version** whose post is already on the issue gets one code-written line, "This proposal is waiting for you again, unchanged.", marker `again:<id>:<send count>`, looked for first.
  - **A gone issue** (`IssueGone`: 404, 410 or a redirect, which the client no longer follows but reads as its status, while the repo itself still reads) starts a count in `polls['gone:<id>']`; a read that goes through ends it, and a network failure or 5xx neither counts nor ends it. After 7 days the proposal ends with the reason "its issue is gone": `failed`, or `ended` for a running trial, whose powers end with it.
  - Roman's comments are kept with the time they were made.
- A label counts only when the owner set it after the proposal was sent (or, for `kept` and `dropped`, after the review), except an owner `no`, which counts whenever it was set. A revision of a proposal Roman has already seen goes onto its issue as a comment, not as a new issue.
- The issue body opens with what Roman needs to see first: a rule it asks to open, statements no page supports, more than one setup, what it leaves out about his part, a measure that cannot be counted, and facts that could not be checked. Then come the proposal, a mark for each fact, and the second reader's verdict.
- A step that carries a proposal id writes it in its stream entry's `proposal` field (an optional field added to `StreamEntry`), and the review counts the trial's steps from that field only. The words `(for proposal <id>)` stay in the line for the reader. The evidence is counted by code from the local day the trial started: the steps by verb, its projects' sessions, its acts, the money booked to it, and Roman's comments.
- **Queue follow-ups after #542 and #547:** a dropped counts toward ending a trial only when set after Roman's answer that started or kept it (`answeredAt`, else `sentAt`). A version sent again after another (v1, v2, v1) has an old post that is not the newest of its id, so its body is posted again under the cycle marker `proposal:<id>:<hash16>:<n>` (adopted when its answer was lost), and a yes binds it. `closedBy` is the newest `closed` event; one a commit made is `a commit`, never the owner's, and an older close of Roman's never stands in for it. A waiting proposal fails as unread only after 14 days AND failed reads on at least 10 local days (`unreaddays:<id>` in `MindState.quest.tries`).
- **The day-30 review, after the review of #547:**
  - The review is written with one call. It is tried once a day and three times in all, and each try is booked in `MindState.quest.tries` before the call. After three failures, code writes the review from the evidence alone.
  - The review is stored on the proposal with the state still `trial` or `kept`. Code's evidence lines are appended to it.
  - Then it is posted on the issue as a marked comment, with what each label does to the powers by name. Only a post that went through moves the state to `review` and starts the 7 days. A failed post is retried every 5 minutes, with no new call.
  - A `kept` label clears the review and sets `trial` to today plus 30 days, so the next review comes 30 days later.
  - Merge cannot end a trial while it is in `review`.
  - After the merge with #542 and #545: the review's try is booked on disk at once (`recordQuestTry`); the question names only the powers in `granted` (none when absent), never `needs`; the post is built by `bodyOf`, with the title and the review as code parts; failed posts are retried under one poll entry, `trialpost`, for all trials.
  - **After the second review of #549:** the hint's answer reaches `mind/hints.json` at once after its call, unposted (`answer` set, `answeredAt` null); only a post that went through sets `answeredAt`, written at once. A failed post keeps the answer and the hints poll retries only the post (no new call); with no issue client the answer waits, never saved as answered. The post's own lines are `fixed` parts. At the coordinator's request, `packages/sim/src/mind-plan.ts` (lines 97 and 441, a lane S file) says 72 hours from `HINT_LIMITS.dueHours`, with its test.
  - **After the second review of #548:** a plan step books `fieldnote:<date>:<index>` on disk before its write call and never calls again; the note call itself has at most 2 tries a day. The written note reaches disk at once as `checking`; a step that died before its check resumes at the check with no new write call, and the check (`notecheck:<id>`, one try) writes `published` or `dropped` at once. Search-result snippets are not in the note's pool (only words Merge holds of the page itself). The checker sees what Merge holds of each cited page (300 characters a line) and is told the record supports only what happened in the quest, not facts about the world. Tests: `1` is not held inside `1.5%`, `$1` not inside `$10`, `2` not inside `21`; with v5 off a fieldnote step is a plain write and the whole tick makes no note call.
  - **With the third review of #548:** a failed review call waits 24 hours (`TRIAL_REVIEW_TRIES` `waitMs: 86_400_000`, three in all), not just to the next local day. Trials write mind state mid-tick only through `recordQuestTry` (quest only).
  - **After the second review of #547:** the try is on disk before the call; the review is on the proposal on disk as soon as it is written (`updateProposalNow`), and the `review` state as soon as the post went through, so a later failure never calls or posts again. A review that cannot reach Roman (no issue, no client, a post that keeps failing) ends the trial, and its powers, once its end day plus `noAnswerDays` has passed. The owner's `dropped` on a trial's issue ends it at any poll, in `trial` and `kept` too (a `dropped` newer than the last `kept`), and needs no hash match: stopping is always Roman's. The evidence line reads "steps Merge marked for it". The post's own lines are `fixed` parts.
  - **After the third review of #547:** a trial in `review` whose issue cannot be read ends once twice `noAnswerDays` have passed since its review, whatever the read failure (a short outage near day 7 never ends a trial Roman kept); the per-proposal unread mark and the gone issue come from #542's second review. The review's marker is unique per cycle, `review:<id>:<trial start>`, and the issue is read for it before posting, so a post whose answer was lost is adopted, never posted twice. The question ends: "A `kept` set before this review does not count. Set it again (remove it and add it)." A trial ended past its end day plus 7 says what happened: "no review was made in time" (none written) or "its review could not be posted in time".
- A field note's `targetId` is `ways` or a proposal id: the quest event it starts from. Its sources must be quotes Merge already holds of that address: the proposal's facts, the map's quotes, its souvenirs and search results. A source that is not held drops the note before the check call. The check (`notecheck`) never falls back: when it cannot be paid for, the note is not started. A dropped note that fits its form is kept with state `dropped`.
- **Field notes, after the fifth review of #548:** `cutsNumber` (shared with the fact check and lane A's souvenir check; it only refuses more) also refuses a quote that ends on a separator after a digit when a digit follows on the page ("$5," from "$5,000"), and one that starts with a separator and a digit right after a digit (",000"). `quoteInHeldLine` counts as unsafe a line edge that is a separator next to a digit, or a number with a short scale ("5k", "$5m", "5 mkr"), and the edge takes in the punctuation around it. The publish cap (2 in 7 days) is checked before any try is booked or paid for, and again before publishing. The note prompt's example is "the site's own page says..." and it says "no pitching": a test runs #550's word list on both note prompts.
- **Field notes, after the fourth review of #548:** the scout's map counts an "allows AI" quote as found from held lines only when they are not a search result's (`mapFrom` skips `from: 'search'`; the page is read instead), so a snippet never reaches a note through the map. A held line is a piece of its page: `quoteInHeldLine` (`proposals/match.ts`) refuses a match that touches the line's start or end where that edge is a digit, a currency sign, `%` or a scale word ("earn $5" cut from "earn $5 000"); the scout map and `sourceHeld` use it. The note prompt and the checker carry the rule "A quote shows only that its site says it, never that it is true. A statement that gives what a site says as a fact about the world is unsupported."; the checker sees every held line as `<host> says: "..."`, except a proposal fact that passed its check (new source kind `fact`), which only the second reader's `yes` makes (not `partly`, not a missing review). `checkNote` re-checks 2 published notes in 7 days before publishing; a new note id skips every `fieldnotes/*.md` on disk, also one that does not parse; note calls need 12 hours between them (`fieldnote:gap`), besides the 2 a day. Tests: `test/fieldnotes.test.ts` "the fourth review of #548".
- **Field notes, after the third review of #548:** `clearQuestTry` writes only `quest` (`writeQuestNow`); the day's note calls are counted under a key of the day that a usable answer never clears; a failed note call waits 24 hours; a search result's snippet is never added to a souvenir's or a read page's words in `questSources`, so it never becomes a held quote; a proposal's fact the second reader said `supports: 'no'` is not a note source. The reviewer's proofs are `test/fieldnotes-review.test.ts`.
- **Field notes, after the review of #548:**
  - The check (`notecheck`) runs with its own system prompt, not as Merge.
  - A proposal's facts count as held only when its check, with the hash of its current text, found their words.
  - Any one quote that is not held drops the note before the paid check.
  - The title is checked for a human claim too.
  - The reason a note was dropped is in code's words.
  - The note's two calls book their tries on disk before they are made (`recordQuestTry`) and clear them on disk after a usable answer (`clearQuestTry`, also used by propose and scout; it writes through `writeQuestNow`, quest only). After a note call with nothing usable: one try in 24 hours; after 3 such in a row field notes pause for 7 days from the last, then the count starts again (`NOTE_TRIES`, `NOTE_PAUSE_MS`, on disk in the quest; the coordinator's decision of 13 Dec: an outage never ends them for good); every note call of a local day, usable or not, counts under `fieldnote:day:<date>`, at most 2 a day (`NOTE_DAY`), and that count is never cleared.
- Hints are the owner's comments on the issue labelled `hints`, one per comment id. Before a hint is passed on, Roman's comment as it is now is the hint (an edit is read again, a deleted comment drops it); after it was passed on it is kept as Merge got it. They are passed on only while Merge is awake, at most 3 in any 7 days. The answer is cut to its first 60 words. It is kept on disk as soon as it is written, unposted, and only the post is tried again (no new call). A `reply` on `hint:<id>` is routed in `landMindStep` to `t.pendingHint`, and `tick/notes.ts` is unchanged.

- **Hints, after the review of #549:**
  - The reply's try is booked on disk before the call (`hint:<id>`) and cleared once the answer is kept (quest only, through `writeQuestNow`); after nothing usable, one try in 24 hours and three in all (`HINT_REPLY_TRIES`, decided 16.6); a failed post is retried with no new call. The post is built by `bodyOf`, with Roman's hint and the answer as code parts.
  - The poll time is in `MindState.quest.polls.hints`.
  - A hint not yet passed on whose comment is gone is dropped.
  - The reply call is given Merge's own stream lines since the hint was passed on, as a data block. It may say what it checked only from those lines.
  - The answer is cut to 60 words and 600 characters, and checked against `Hints`, before it is posted. A post that fails leaves the answer on disk with `answeredAt` null, and only the post is tried again.
  - Dates are local.
  - `HINT_LIMITS.dueHours` is 72 (decided 15.11), and the new `answerChars` is 600.
- **Follow-ups after #549:** nothing new is sent while any proposal file does not read (`questUnreadable(quest, 'proposals', true)`, the propose step's rule), as a broken file could hide a waiting proposal or a running trial from the counts; answers are still read. A `.md` under proposals/ or fieldnotes/ whose name is not an id but that parses as one is unreadable, so the health warning shows it; one that does not parse is ignored with a note. A hint reply whose prompt is too long uses no try, but its days are counted (`hintlong:<id>`): after 3 it leaves the prompts and Merge is told once (`hintSpent`, used by the plan check too). The field note prompt says "Four rules".
- **The quest files and hints, after the fourth review of #549:** a proposal or field note that does not parse holds only itself: it is not in the tick's list and no write goes over it, so the queue, the clock, the trial review, the fact check and field notes go on with the rest. They wait for the tick only when the folder itself cannot be listed (`questUnreadable` counts a folder only by its own path; the propose step alone still waits on any file, `questWaits(..., true)`). A `.md` there whose name is not an id (README.md) is ignored with a tick note, never unreadable. Merge is told once a day while awake (`questFilesStep`, last of `V5_INTAKE`): "The file <path> cannot be read; Roman has to look." The tick notes say it every tick, and `mind/health.json` carries the warning "a quest file does not read: <paths>" (`badQuestFiles`, health.ts and ticklog.ts, assigned to lane B for this). A hint reply try is given back when no call was made (no key, the budget, the credit wait, a prompt too long: `NO_CALL_REASONS`); a call that failed keeps it. A hint whose 3 tries are spent leaves `hintsBlock`, and Merge is told once that it went unanswered. `writeV5File` removes a leftover `<path>.tmp` before writing. A hints.json with one bad entry stays unreadable as a whole.
- **Hints and the quest files, after the third review of #549:**
  - A quest file that does not read is unreadable, never empty (`QuestState.unreadable`, by path): `mind/hints.json` or `quest/ways.json` that does not parse or fails its schema, one proposal or field note that does not parse (`readQuest` reads them one by one and names each; `world.ts`'s `readProposals` still drops them silently for other lanes), or a folder that cannot be listed. Steps that use it do nothing that tick: `hintsStep` and `hintReplyStep` (hints); the queue, the 7-day clock, the trial review and the fact check (proposals); the propose step (proposals, and the map for `ways`); the field note (proposals, map, field notes). `writeV5` and `writeV5Now` never write over a path that did not read.
  - Every v5 file is written whole or not at all: a temporary file renamed over it (`writeV5File`).
  - A hint whose reply tries are spent (three) is still waiting but never overdue, so the plan check stops asking for a reply step on it.
  - An answer's post carries the hidden marker `hint:<id>`; before posting, the hints issue is read for it, and a post that went through before `answeredAt` was written is adopted, never posted again.

## Schema additions

- `StreamEntry.proposal` (optional, a proposal id): the proposal a v5 step serves (#547).

All are optional and additive, so an existing world and the three sample worlds parse unchanged. Lane S is finished, so lane B adds its own fields (the coordinator's word).

- `Proposal.comments` (optional): Roman's own comments on its issue, the newest 20, as `{id, at (creation time), text}`. Quoted lines are taken out. The site never shows them.
- `Proposal.sentHash` (optional): the hash of the text sent to Roman. An answer counts only while the proposal still has this hash.
- In `formatProposal`'s `KEYS`, `comments` and `sentHash` come after `history`. The needs at Roman's yes live in lane C's `Proposal.granted` (#527); the queue writes it at the yes.
- `ProposalCheck.hash`: the hash of the proposal text that was checked.
- `MindState.quest` (`QuestMindState`):
  - `polls`: the last run of each poll, by name;
  - `fetches`: the check fetches of one local date;
  - `tries`: paid calls whose answer was not usable, by key, with the day's tries, the total and the next allowed try.
  - Nothing of the quest is kept in process memory.

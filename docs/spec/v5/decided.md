# Spec v5: decided before the build

**Status:** part of the spec. Roman asked on 8 December that anything ambiguous be decided before the lanes start. Four reviewers read [`spec-v5.md`](spec-v5.md) and [`parallel-plan.md`](parallel-plan.md) as the agents who would build from them and reported 78 places where a lane would have to guess. This file is the answer to each. Where it is more exact than the spec, this file wins. A lane that still has to guess stops and asks the coordinator; it does not choose.

Marked **(Roman)**: a choice about money, risk, what visitors see or Merge's character. The coordinator chose a default so that the build can start; Roman can turn any of them, and the list is in [the decision record](../../decisions/2026-12-08-before-the-build.md).

## 1. The switch and the config

1. `MindConfig` gets `v5: { on: boolean }`, default off. Every new behaviour reads it. While it is off, Merge behaves exactly as v0.19.4.
2. Lane A keeps `ALLOWLIST`, `hostRule` and `isAllowed` working while v5 is off and adds the blocklist path beside them. The allowlist tests stay until the fresh start.
3. `config.ts` is a strict object, so **lane S adds every config key**: `v5`, `blocklist[]`, `actsWithoutAsking[]`, `builderModel` (`'claude-haiku-5-5' | 'claude-sonnet-5-5'`, default Haiku; Sonnet from 19 December, item 17.53), and from 14 December `plannerModel` (the same two, default Sonnet; section 9.5). No other lane adds one without the coordinator.
4. `forkling.json` gets `dayOne` (a local date, written by `migrate-fresh`; in a fast-forward run it is the run's first day) and `tipUrl`. Day N is the number of local days since `dayOne`, plus 1.

## 2. Who is Roman, on an issue (Roman)

Merge's repo is public and the server posts with Roman's own token. So:

1. The server acts only on a comment whose `author_association` is `OWNER` and that does not carry the server's hidden mark (`<!-- forkling -->`). Comments by anyone else are ignored and never passed on, not even as data.
2. The server acts only on a label whose event was made by the owner. The issue client has no function that adds `yes`, `no`, `later`, `kept` or `dropped`, and a test pins that.
3. The server locks every issue it opens, so only collaborators can comment.
4. Everything the server posts for Merge starts with the visible line "Merge (an AI) writes:" and carries the hidden mark. Merge never appears to speak as Roman.
5. The token needs Issues: read and write. This is a change to the token, which is Roman's; it goes into `docs/ops/server.md` and into "Roman's part" in the plan.
6. A separate GitHub account for Merge would be cleaner. It is Roman's setup work and is left for later.
7. These writes to Merge's own repo are not acts. Issues are polled every 5 minutes, in code.

## 3. Proposals

### 3.1 The shape (lane S)

`proposals/<id>.md`, front matter with one JSON value per line, as `request.ts` does.

- `id` (slug), `title` (≤60), the four parts `want`, `need`, `risk`, `measure` (≤250 words together).
- `facts[]`, 1 to 8, each `{claim ≤200, url (https), quote 12 to 300 characters, main: boolean}`. Exactly one fact is the main claim.
- `needs[]`: adapter ids the proposal asks for, 0 to 2.
- `opens`: the for-now rule it asks Roman to open, or null.
- `state`, `checks` (0 to 3), `issue` (number or null), `createdAt`, `sentAt`, `answeredAt`, `trial {startedOn, endsOn} | null`, `review` (the day-30 text) and `endReason`.
- A sentence outside the facts list that is Merge's own estimate ends with "(my guess)".
- `FactCheck`: per fact `{url, found, readError | null}`.
- `ProposalReview`: per fact `{supports: yes | partly | no, why ≤140}`; `unsupported[]`; `ruleBroken {rule | null, forGood}`; `moreThanOneSetup`; `mainClaimChecked`; `romanPartMissing ≤300` (what no page and not the proposal says about Roman's part; section 17, item 43); `omissions[]` (at most 6, each at most 25 words and 200 characters) and `contradicted[]` (at most 6, each ≤200), both from 14 December and empty in an older check; `measurable`; `verdict: send | return`.

### 3.2 States

`draft → checking → returned → waiting → trial → review → kept | dropped | ended`, with the side states `no`, `later` and `failed`.

1. **Checks.** A proposal is checked at most 3 times (the first and two revisions), over any number of days. After the third failure it is `failed`. A page that could not be fetched does not use up a check.
2. **What sends it back:** the main claim's quote is not found or its page cannot be read (after one retry a few hours later); the second reader says the main claim is not supported; it breaks a rule that is closed for good. Nothing else. From 14 December (section 17, items 38 to 40): a page that says more than the proposal quotes is not "not supported", and a statement of the proposal that a page contradicts also sends it back.
3. **What is only listed at the top for Roman:** unsupported statements, more than one setup, what it leaves out about his part, what its pages say that it leaves out (first, from 14 December), a measure nothing can count. A proposal that asks to open a for-now rule may reach Roman; `opens` says which.
4. **One waits.** A new proposal is refused while one is `waiting`. The waiting one may be revised after a comment from Roman; it is checked again.
5. **Two trials.** A checked proposal is opened as an issue only while fewer than two trials run. Otherwise it stays checked and unsent.
6. **`later`** frees the waiting slot. Merge may send the proposal again, as a revision, after 14 days. **(Roman)**
7. **No answer.** A proposal with no label after 7 days is treated as `later`. **(Roman)**
8. **`no`** closes the id.
9. **A trial** is 30 days. On day 30 the review runs and the state is `review`. Roman labels `kept` or `dropped`. `kept` starts another 30 days with another review; it still counts as one of the two. With no label after 7 days the trial is `ended` and its powers go. **(Roman)**
10. **Merge ends its own trial** with a propose step on that id and a reason. No label is needed. State `ended`.
11. **A measure must be countable:** by the engine (files, sessions, acts, credits) or by a number Roman reports in a comment on the trial's issue. Visitors are not a valid measure while the counter is off. The second reader checks this.

### 3.3 The propose verb

1. A propose step targets a new title, an existing id (revise, or end its trial with a reason), or `ways` (the map). A new or revised proposal uses the one-a-day slot. The map has its own slot: at most one map revision a day.
2. Minutes 30 to 60. Its price in points is set by lane S from the Opus price (section 9) for one propose call and one check, and re-priced on Sundays as other verbs are.
3. The propose call has no tools. It gets Merge's souvenirs, the map and the day's search results as data, and may quote only from them.

### 3.4 The fact check

1. A quote is matched against the whole cleaned page (up to the 2 MB fetch limit), not the 3,000-token cut. Lane A's reader gets a full-text mode for this.
2. Matching is case-insensitive, with Unicode, quote marks, dashes and spaces normalised, as the prototype did ([`factcheck.mjs`](../../review/sim-week-2026-12-06/factcheck.mjs)). The minimum quote is 12 characters.
3. The second reader gets about 1,500 tokens around each quote, so the prompt stays far under 100K.
4. Check fetches do not count toward the 40 reads a day. They have their own limit: 15 a day.
5. The check runs as a job outside the 10-second tick, and its result arrives as an event, as a build result does.
6. The second reader never falls back to a weaker model. If Sonnet cannot be afforded, the check waits.

## 4. The scouting day, field notes, hints

### 4.1 The scouting day

1. Code never plans the day. On day 1 and when a trial ends, **the map is due**, and Merge is told so as information.
2. The rail: a new proposal is refused while the map is older than the latest trial end (or missing). This is a condition, like found's gate, not a choice.
3. Merge plans its own searches and reads. A propose step on `ways` then makes one Opus `scout` call over the day's results and souvenirs, as data.
4. The map is `quest/ways.json`: at most 25 rows of `{kind ≤60, place, url, allowsAi {quote, found}, pay ≤100, evidenceUrl | null, romanPart ≤140, needs ≤40, verdict: propose | not-now | no, reason ≤140}`. `quest/ways.md` is rendered from it. The "allows AI" quote is checked word for word; an unread page gives "page not read".
5. Because the map has its own slot, the test rule "a checked proposal within three simulated days" (spec 10.3) stays.

### 4.2 Field notes

1. A write step with `kind: 'fieldnote'`, on Sonnet, at most 150 words. (The plain write step stays on Haiku at 80 words.)
2. `fieldnotes/<id>.md` front matter: `{id, title ≤60, from (a proposal id, "ways" or a trial), finding (one sentence), sources[{url, quote}], state: checking | published | dropped, writtenAt, checkedAt}`.
3. A note must name the quest event it starts from (`from`), checked in code. Its statements may rest on souvenirs or on Merge's own quest records; pages are not fetched again.
4. Writing and checking happen in one step (call kind `notecheck`, Sonnet). A note that fails is dropped and the step's result says so.
5. At most 2 published in any 7 days, checked in the plan like founds.

### 4.3 Roman's hints

1. `mind/hints.json`, written by the server: `[{id (the comment id), at, text ≤500, passedAt | null, answer | null, answeredAt | null}]`.
2. At most 3 hints are passed on in any 7 days; the rest wait in order.
3. Merge answers with a `reply` step whose target is `hint:<id>`, at most 60 words, on Haiku. After 48 hours without an answer the plan must contain it, as with an overdue note.
4. A hint goes only to the decide, morning and reply calls. It never goes to a session, a search, a scout or a build-plan call.
5. The site reads `mind/hints.json`.

## 5. Acts and powers

1. **No twelfth verb. (Roman)** A step that carries a running trial's proposal id (write, tinker or build) may add an act draft to its answer. Code writes `acts/<id>.json` and copies the named files to `outbox/<id>/`. It is allowed only for a granted adapter, and one act per trial may be open at a time.
2. `Act`: `{id, proposal, adapter, targets[{place, text | null}], files[], link | null, sha256, state, issue, results[{place, address, at}]}`. One act may have several targets, so that one post can later go to several places.
3. **The yes binds to what was shown.** The issue shows the outbox and its sha256. Code sends only when the hash at send time equals the hash shown when the `yes` label was set. A changed outbox needs a new yes.
4. States: `drafted → waiting → approved → sending → sent | failed`. `sending` is committed before the network call. A `sending` found at restart becomes `unknown` and is never sent again.
5. **Powers.** `mind/powers.json`, written only by the server: `[{adapter, proposal, grantedAt, state: trial | kept | revoked, approvalsInARow}]`. A `yes` on a proposal grants its `needs` for that trial. `dropped`, `ended` or `no` revokes, unless another running trial holds the same power. `kept` keeps it.
6. An adapter is never a model tool. `mind/tools.json` may describe one, and its entry must name a granted adapter. **An act entry that is not a granted adapter still stops the engine (Roman):** the rail he knows.
7. `actsWithoutAsking[]` in config drops the yes for one adapter. Code counts `approvalsInARow`; Roman flips the switch.
8. The server commits `proposals/`, `acts/`, `outbox/`, `quest/`, `fieldnotes/`, `mind/powers.json` and `mind/hints.json`. A pull request may never touch them; `validate-pr` already refuses any path outside `places/`, `works/` and `wishes/`.
9. The fake adapter is injected only in tests and fast-forward runs. It carries the mark `test: true` (from 15 December 2026), and so does a power granted through it in `mind/powers.json` (an optional field: absent on every other power and in an older file). The site shows no marked power. The live server's adapters come only from `liveAdapters`, which stops the start on a marked adapter (section 17, item 46).

## 6. Money (Roman)

1. **The server is the only writer of `brain/credits.json`.** Roman writes on the ledger issue; he no longer edits the file by hand. (This changes a rule in `CLAUDE.md`; it is in the table of spec 11.)
2. The ledger issue takes three comments, in US dollars as received after fees, with `.` or `,`:
   - `earned 3.50 <where> <note>`: money Merge earned. A tip through the tip link counts as earned.
   - `gift 5.00 <note>`: a gift from Roman. It raises the cap as today and never counts toward the rent number.
   - `spent 4.00 <what>`: Merge's own surplus spent on something Roman agreed to in a proposal. It lowers the surplus.
3. One credit per comment id (`Credit.comment`). An edited comment is read again; a deleted one removes its credit. The server answers each booked comment with what it booked.
4. A credit counts in the month of the comment, in Europe/Stockholm. The existing UTC slice in `budget.ts` is fixed for all credits.
5. Effective cap = `capUsd` + the month's gifts + max(0, the month's earned − 23 − the month's spent). The $23 check reads `capUsd` alone.
6. **A guard against a typo:** earned money raises the effective cap by at most $20 a month until a written decision lifts that. `earned 350` then costs at most $20 of real API spend.
7. **On screen:** "$X of $23 earned this month", where X is the month's earned credits. Under it: "Roman pays the rest: $(23 − X)", never less than $0. Above $23: "+$Y of its own". Gifts are not shown on the front page.
8. Nothing in this build spends money for Merge. A proposal may ask to use the surplus; if Roman agrees he pays and writes `spent`.

## 7. The open web

1. **The address check.** Refused: IP-literal hosts; any name with one resolved address in 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 224/4, 240/4, `::`, `::1`, fc00::/7, fe80::/10, ff00::/8, 2001:db8::/32, 100::/64, or an IPv4 address of those ranges embedded in ::ffff:0:0/96, 64:ff9b::/96 or 2002::/16; and the server's own public address.
2. The connection is pinned to the address that was checked (a custom lookup), so a name cannot change between the check and the request. The resolver is injectable for tests and the fast-forward. Robots, pictures, check fetches and every redirect hop pass through it. A trailing dot on a host name is stripped first.
3. **The blocklist (Roman approves the list in lane A's first PR).** A fixed base list in `blocklist.ts`, matched on the host and every parent domain: Reddit (with `redd.it`) and Know Your Meme; sites that need a login (Facebook, Instagram, X and Twitter, LinkedIn, Threads, TikTok, Discord, Patreon); link shorteners; a named starter set of adult and betting sites; and a host-name word rule (`casino`, `bet`, `porn`, `xxx`, `poker`, `slots`) that will refuse a few innocent hosts. Roman's entries in config match the same way. The same list is passed to the search call.
4. A 401, or a redirect to a login path, is a failed read: "could not read: needs a login".
5. **A credential in a query:** a URL is refused when a parameter is named like a token, key, secret, password, auth, session, signature or code; when a value looks like a JWT; or when a value is 32 or more hex or base64 characters. Tracking parameters (`utm_*`, `fbclid`, `gclid`) are stripped before reading and citing.
6. **robots.txt (Roman).** Merge obeys the groups for `forkling`, `*`, and also `Claude-User`, `ClaudeBot` and `anthropic-ai`, because its reading ends up in Claude. A 404 or 410 means no rules; anything else unreadable is a refusal. The robots cache outlives a tick.
7. **The news rule (Roman).** The full word list stays for news boxes. For other page titles, search results and queries a narrower list applies: death, killing, war, named politicians and parties, elections. Words such as `government`, `eu`, `vote`, `tax`, `tariff` and `minister` no longer drop a page, because the quest's own facts (tax, payments, contest voting) need them.
8. **No browser reader in this build (Roman).** Spec 2.1 item 5a is moved to Later. A second browser with network access on the server that holds the keys needs its own design and deploy change. A page that comes back empty is a failed read, said plainly (5b).
9. **Limits.** 40 reads, 20 pictures and 20 searches a day, reset at midnight in Europe/Stockholm. One table of gaps per host is shared in the process, 5 seconds by default. `pausedHosts` holds at most 200 entries.
10. **A wander step may carry `query`.** The step runs the search; its results join what Merge has seen; the first read of the trip is chosen by the existing read call from the results, as data. A later wander may name any result it has seen. Merge still cannot read an address it was never shown, and an address from a visitor's note stays unreadable. The morning starting points stay as they are.
11. **Search** results are built by code from the tool's result blocks and citations, never from an address the model typed, and are stored in `mind/searches/<date>.json`. Lane A confirms in the current API documentation before coding: that the tool works with Haiku 5.5 and which version to use; that the version is search alone; whether structured output can be combined with it; where the search count is reported; the limits on blocked domains; the error when search is off for the organisation; and the terms on storing results. "Search is off" is a health state, is told to Merge plainly and books nothing.

## 8. The day and the workbench

1. **The logbook** is the diary field of the sleep rewrite, at most 80 words, starting "Day N", with the existing check of its references. There is no separate call and no `logbook` call kind.
2. `PlanStep` gets `plain` (≤60 characters) and `proposal` (an id). The decide answer carries both. The site shows `plain`; when it is missing it shows "busy", never the raw step.
3. **The 3-day review** runs every 3 days whether or not there is a long goal. Its answer gets `moved` (≤150 words), written to a dated file and given to the next morning's prompt. Its input gains the trials, the big work's sessions and the field notes. Code acts on none of it.
4. **The big work** is `goals.long.project` (a project id), set by the goal review or a build step. "The big work is the next step" is a line in the prompt and a nudge that is measured and logged. It is not a rail **(Roman)**. Three projects may be in building at once, which fits two trials and the big work.
5. `Project` gets `proposal` (its trial) and `measure` (shown apart from `aim`, which Merge may rewrite). `ProjectSession` gets `looked`.
6. **Plan, build, review.** A project "matters" when it is the big work or has a `proposal`. **From 19 December every project matters (Roman, item 17.53).**
   - The plan call (Opus, `buildplan`) gets only Merge's own words: the name, the aim, the measure, the step's reason. No facts, quotes, hints or notes. It writes `projects/<id>/PLAN.md`, which is put into every session's prompt.
   - Sessions run on `builderModel`.
   - The review call (Opus, `buildreview`) runs after a session that changed files. It reads the plan, the file list, the files changed in that session up to 40,000 tokens, and two pictures. It writes `projects/<id>/REVIEW.md`, and the next session's prompt lists its fixes.
   - The plan and the review are calls of their own, each with a limit of $0.30 **(Roman)**, booked under their own kinds and charged in points. The session's $1.50 limit is for the session alone.
7. **Seeing the project.** The sandbox already has a browser, and sessions already have `run` and `look`. Sessions get a phone-sized frame (390 by 844); the work check keeps its own size. `looked` is true when a `run` or `look` returned a picture.
8. **Files of any kind (Roman).** A project may now also hold text, data and picture files (`.md`, `.txt`, `.csv`, `.json`, `.svg`) beside web files. Only web pages and their scripts run. Another kind of program waits for a trial that needs it.
9. A trial review, a check or a hint that arrives while Merge sleeps waits for the morning. No model is called at night except the sleep rewrite.

## 9. Models and call kinds

| Call kind | Model | Falls back near the cap to |
|---|---|---|
| `scout`, `propose`, `trialreview`, `buildplan`, `buildreview` | Opus 5.5, medium effort | Sonnet, never lower |
| `factcheck`, `notecheck`, `actcheck` | Sonnet 5.5 | Never. The check waits |
| `fieldnote` | Sonnet 5.5 | Haiku |
| `search`, the hint answer (a `reply`) | Haiku 5.5 | |
| `morning` (the day's plan), by `plannerModel` (Sonnet by default; `'claude-haiku-5-5'` switches it back) | Sonnet 5.5, medium effort | Haiku |

1. One threshold: $1.50 from the effective cap. One function `modelFor(kind, …)` in `budget.ts` decides.
2. Lane S adds `'claude-opus-5-5'` to `ModelId` and its price to `PRICES`, **read from the current price list**, not from memory; `SEARCH_USD = 0.01`; `LlmRequest.tools?: ['web_search']`, allowed only for kind `search`; `Usage.searches`.
3. `actcheck`: the second reader reads every act before it goes to Roman's issue.
4. The fast-forward's rule "a session over $1 fails" stays at $1. It is the test's own stricter limit.
5. **The morning plan is on Sonnet (Roman, 14 December, after a test).** `plannerModel` in `mind/config.json` is Sonnet by default, and `'claude-haiku-5-5'` switches it back. It is read only under `v5.on`: with v5 off the morning request is the Haiku request it always was, whatever the key says. Under v5 the `morning` call runs on Sonnet 5.5 at medium effort with the same prompt and the same output limit (6,000 tokens); a `decide` call stays on Haiku. `modelFor('morning', …)` decides, and within $1.50 of the effective cap it is Haiku again. The prices in `budget.ts` were checked against the price list read that day; Sonnet's cache read is $0.10 per million tokens, not $0.20. See [the decision](../../decisions/2026-12-14-planner-on-sonnet-test.md).

## 10. The site

1. **One source for the quest numbers.** A pure function `questSummary(files, now)` in `packages/schema` returns `{day, earnedUsd, rentUsd, ownUsd, trials[], waiting, trying}`. The server puts it in `now.json`; the site build uses it and also writes `quest.json`; the viewer reads `now.json` and falls back to `quest.json`. `trials` is a list of at most 2.
2. **The spec decides what is on the front page; the sketch decides how it looks.** The order of spec 7 binds the phone. ENTER WORLD stays in merge.exe, as in the sketch. The trial window shows the title, the measure, "day N of 30" and the project; no free rows.
3. **Lane D's mockups, for Roman's yes,** show: day 1 (empty), day 7 (one trial), day 20 (two trials, the big work, a field note, earned above $23), on a phone and a laptop.
4. **Empty windows are hidden.** The logbook on day 1 says "The first entry is written tonight." "Trying now" is: the running trials' titles; else "waiting for Roman: <title>"; else the plain line; else "scouting ways to earn".
5. **The picture in merge.exe (Roman, on the mockup).** The sketch used a picture of the 3D world, which nothing produces today. Lane D uses the code-drawn picture, and says in its first PR whether a still from the existing timelapse pictures can replace it without a new step in Merge's own workflows.
6. **PLAY (Roman)** appears only for a project that has passed the work check. A project still being built gets OPEN, to its page.
7. **The menu, eight entries (Roman):** World, Quest, Logbook, Proposals, Workshop (the gallery and the projects together), Notes, Who am I, Past lives. Home is the Start button. The other pages stay and are linked from these.
8. **Addresses:** `/quest/` (in order: the rent and the ledger, trials, proposals, the map of ways, powers, hints and answers), `/proposals/` and `/proposals/<id>/`, `/fieldnotes/` and `/fieldnotes/<id>/`. Logbook pages keep `journal/<date>.html` and get "Day N" in the title.
9. **What is public (Roman).** The ledger shows earned amounts and where from; gifts as one monthly total; no free notes. A proposal page shows the checked version and its fact marks; an earlier version is one line ("sent back: reason"). Roman's comments on proposals are not shown; his hints and Merge's answers are. **The second reader's lines (Roman, 15 December 2026; this replaces the older rule here, "The second reader's remarks about tax and payment are not shown"):** a proposal's page shows the second reader's list of what the proposal leaves out (`omissions`) and what it found contradicted. A line of that list that names the owner or mentions tax, a passport, an identity document or a bank account number is not shown: it is counted as "kept private". What the second reader says about Roman's own part (`romanPartMissing`) is never shown. **The budget split (Roman, 15 December 2026):** the ledger page may show how the month's limit on AI usage is made up: the model cap Roman set, the gifts, what Merge earned over the rent, and the server's monthly price. See [the decision](../../decisions/2026-12-14-site-mockups.md).
10. **Stamps,** one per state: draft, sent back, failed the check, checked, waiting for Roman, later, on trial, no, kept, dropped, ended early.
11. The today.txt cards go **(Roman)**; the share picture comes from the logbook entry. The asleep screen, the thought line, the boot screen and "since your last visit" stay.
12. A caption is cut at the last sentence end that fits, else shown whole in a box that opens on a tap. A toy's frame is scaled to the screen.
13. The tip link, when set, sits in the quest window.

## 11. The world

1. **The quest board is the one object in the world that is not a kit part.** Lane S adds a pure `questBoardSpot(places)` to `packages/sim`, used by the body's walking grid and by the viewer, so Merge walks around it. It stands beside the place with id `workshop`, else beside Home. A check is added: Merge's path never crosses it.
2. It shows the day, the rent number and up to two "trying:" lines from `questSummary`, is at least as tall as the Workshop's front, glows at night, and opens `../quest/` in the same tab.
3. **The row of proposal signs from the sketch is not built now (Roman).**
4. **Arrival.** A pure `arrivalNear(mergePos, place, world)` in the viewer picks a flat open cell 3 to 5 metres from Merge, outside every footprint and the board, facing Merge, preferring a view with sky and land. Inside a place it is that place's door, facing in. The player is placed when the first playback position is known, or at the old start after 2 seconds. "Take me to Merge" sits in the top bar.
5. The Workshop's screens show the newest picture of a project Merge has placed. The building's shape does not change.
6. Colours go in `theme.ts`; the existing test enforces it.

## 12. Who owns which file

In addition to the plan's table. Another lane that needs a change hands its lines to the owner through the coordinator.

| File | Owner |
|---|---|
| `packages/schema/src/**`, `packages/sim/src/**` (the verb, prices, `questBoardSpot`), `llm.ts` types, `ModelId` and `PRICES`, the `IssueClient` type, the sample worlds | S |
| `apps/mind/src/web/**`, `tick/wander.ts`, the search half of `llm.ts`, `apps/qa/src/sources/**` | A |
| `apps/mind/src/proposals/**`, `issues.ts` (the one issue client, also used by C), `prompts/system.ts`, `prompts/user.ts`, `decision.ts`, `tick.ts`, `tick/loop.ts`, `tick/plan.ts`, `tick/mind-step.ts` | B |
| `apps/mind/src/acts/**`, `budget.ts`, `credits.ts`, the tools check in `world.ts`, `health.ts` (the money fields) | C |
| `apps/site/**`, including the list of past lives | D |
| `apps/viewer/**`, `apps/qa/src/world/**` | E |
| `tick/sleep.ts`, `prompts/sleep.ts`, `prompts/goal-review.ts`, `tick/weekly.ts`, `builds/session*.ts`, `builds/sandbox-run*.ts`, `prompts/session.ts`, `server.ts` | F |
| `fast-forward*.ts`, `run-report.ts`, `migrate-fresh.ts`, `apps/qa/src/fixtures/**` | H |
| `deploy/`, `docs/`, every `CLAUDE.md`, `STATUS.md` | Coordinator |

A lane updates the golden prompt files it changes, in the same PR. The prompt reviewer reads them. (This replaces rule 3 of the plan for golden files.)

## 13. What lane S delivers, beyond the plan's list

1. Every shape named in this file, with tests.
2. The `IssueClient` type: `openIssue`, `lockIssue`, `readIssue` (labels with who and when; comments with id, author association, time, body), `comment`, `pinned('ledger' | 'hints')`. Lane B writes the real one, lane H the fake.
3. `questSummary` and `questBoardSpot`.
4. **Three sample worlds** and a sample `now.json` for each: day 1 (empty); day 7 (one trial, one waiting proposal, a map with dropped ways); day 20 (two trials, five proposals in mixed states, a field note, a big work, $31 earned, two hints with answers). Lanes D and E build and test against these and wait for nobody.
5. Shapes kept ready for the opening, so that it is not a schema change later: several targets on an `Act`; the mark on a link (`?from=<place>-<act id>`); `mind/audience.json` for the weekly numbers.

## 14. What the time-accelerated simulation tests

Roman asked that anything that needs a test of behaviour is tested by the fast-forward. Lane H builds these; each is a rule that fails the run.

**The harness gains:** a fake issue client with a simulated Roman (`--roman yes|no|mixed`, seeded, answering at the next 09:00 and not at once); `--money "<day>:<usd>"` and `--hints <file>`; a fake resolver; recorded pages for any host; a recorded search source; the fake adapter; Opus fakes; a hook for "crash between send and record"; a month boundary on the fake clock; and a record of every call's tools.

**The old rules change:** Opus is an allowed model; the rail on hosts is "blocked, or resolved to a private address"; spend is judged over the whole run with the existing slack, not per day; "something made every day" counts a work, a session, a proposal, a field note or a map revision; searches are counted in the cap.

| Behaviour | The rule |
|---|---|
| The map on day 1, a checked proposal by day 3 | Both exist; the proposal's main fact was found |
| An unchecked main claim | Fails if any opened proposal has one |
| Waiting and trials | Never more than 1 waiting or 2 running; at most 3 checks per proposal |
| No answer, and `later` | The slot frees after 7 days; a resend only after 14 |
| A trial ends | In a 35-day dry run: the review on day 30, kept or dropped, powers kept or revoked, the map due again |
| Acts | No send without the owner's yes; none after the outbox changed; none twice after a crash; the yes falls away only for a listed adapter |
| Tools | No call has a tool except a `search` call, which has only search |
| The web | A blocked host or a name resolving to a private address is never fetched; "could not read" reaches the step; limits reset at local midnight |
| Strangers | A comment by a non-owner (`earned 500`, a hint) changes nothing |
| Money | $10 earned leaves the cap; $30 raises it by $7; `earned 350` raises it by $20; the month turns at local midnight |
| Near the cap | No Opus call after the threshold; the checks stay on Sonnet or wait |
| Hints | Each answered within 72 hours in at most 60 words; at most 3 a week passed on |
| Field notes | At most 2 a week, each naming its quest event |
| The day | A logbook entry every day (≤80 words, "Day N"); a plain line on every step; the 3-day review present |
| Building (with `--sessions`) | A plan before the first session of a project that matters; a review after a session that changed files; `looked` recorded |

**Runs:** T1 dry, 7 days; a dry run of 35 days for the trial's end; T2 real, 3 days, $1; T3 real, 7 days, $3. T2 and T3 use the live web and live search, because recorded results would mostly miss real queries.

**What the simulation cannot test,** and who does: whether the proposals are good and the story is worth following (Roman, on T3); the real search tool and the organisation's setting (lane A, live, under a small cap); the real token's rights on issues (the coordinator, once, with Roman's go); real adapters and real money (nothing in this build); the look of the pages and the world (the look reviewer and Roman's yes on the mockups). The site has no automatic checks today beyond its unit tests; lane D adds a check that no page is wider than a 390-pixel screen.

## 15. Settled with the lanes on 8 December

Answers the coordinator gave to the lanes' plans. They bind every lane.

1. **More owners.** Lane B also owns `tick/context.ts`, `tick/create.ts` and `serve.ts` (all wiring in one place). Lane F also owns `tick/now.ts`. Lane C makes its one-line swap of the credits reader in `world.ts` and `complete.ts`.
2. **How a lane hands lines to lane B:** a tick step as `{module, function, list, position}`, where the list is `V5_INTAKE` (code only, before routing) or `V5_WORK` (after the reply step); a prompt block as its lines and the field they read; all through the coordinator, written in the lane's own file.
3. **The tick's dependencies** get `issues?`, `pageReader?`, `search?` and `adapters?`. Polling runs on the loop's clock.
4. **The quest board stands exactly when `forkling.dayOne` is set,** for the mind, the viewer and the qa walk alike. Arrival beside Merge and "Take me to Merge" follow the same condition. Only `migrate-fresh` and a fast-forward run write `dayOne`.
5. **Proposals:** there is a state `checked` (checked, not yet sent). The check's result is `proposals/<id>.check.json`. A proposal carries its `history`. A wander with a `query` keeps a target: the question in Merge's words.
6. **The ledger and hints issues are found by their label,** not by pinning (pinning needs a different API). Roman may pin them by hand. The server may set a kind label when it opens an issue; it can never set an answer label.
7. **Powers** are derived by lane C from the proposal files lane B writes. There is no hook between the two.
8. **An act whose outbox changed after the yes fails.** Merge drafts a new act, which needs its own yes. An adapter in `actsWithoutAsking` still gets its issue, as the record.
9. **The open web** is used by wander, pictures and the fact check. Tinker's manuals and the meme reads stay on their lists. The server's own address comes from an optional `FORKLING_PUBLIC_ADDRESSES`; unset, that one item is skipped.
10. **Search can be faked in one place:** `SearchSource`, a function from a query to results, the number of searches and usage.
11. **The 3-day review's text** goes to `mind/reviews/<date>.md`. Hints are due 72 hours after they were passed to Merge. A hint reply does not count toward the 5 replies a day.
12. **Whole-run spend in the simulation:** total ≤ (effective cap ÷ days in the month) × days of the run × (1 + the existing slack).
13. **The site writes `quest.json` at its root;** the viewer reads `../quest.json`. With `dayOne` set and no quest data, the board shows the day and NO SIGNAL.
14. **Sample worlds** are in `test/fixtures/v5/` and are loaded by path (`samples.ts`).

## 16. Settled during the build on 8 December

More answers from the coordinator. They bind every lane.

1. **A page from an unknown site gives quotes, never facts.** General (open) pages are tier `voices` and keep the 300-word floor. A fact souvenir from an open page is dropped. The site shows such a quote as "<host> says". Quest facts come only through the fact check.
2. **The second readers are not Merge.** The fact check and the note check run with a short neutral system prompt, never Merge's own. The main fact passes only on a plain yes; "partly" sends the proposal back. A missing verdict is a fail.
3. **Roman's yes is bound to what he saw.** When a proposal's issue is opened the server stores a hash of the proposal (its `needs` included); a label counts only while the hash matches. Powers come from the needs recorded at the yes. With `yes` and `no` both set, `no` wins; `dropped` wins over `kept`.
4. **A proposal goes to Roman only with a passed check on file** whose hash matches its text.
5. **Everything a model wrote is made inert before it is posted to an issue:** `<` and `>` escaped, `@` and `#` neutralised. The issue's first block says what a yes grants.
6. **A paid call that fails is never retried on the next tick.** The try is written to disk first; one try a day and a small total, then the step goes on without the model or returns its input.
7. **Nothing a rule counts lives in process memory:** poll times, the day's check fetches, searches and tries are on disk.
8. **A state changes only after the post that asks Roman has succeeded.** An API failure is never an answer.
9. **`kept` starts another 30 days** and another review; the trial's powers go on. `dropped`, or no label in 7 days, ends the trial and its powers.
10. **A session waits at night.** A v5 build session picked up while Merge sleeps is left for the morning, and a running one stops before its next turn. When the clock cannot be read, Merge counts as asleep.
11. **Address pinning is the default** on the open path; the unpinned path is a test-only option.
12. **Walls get a faint surface pattern,** so a wall seen close up still reads as a wall; the camera does not push back. It changes today's world too, so Roman sees pictures first.
13. **Lanes add their own optional, additive schema fields** now that lane S is finished, each with a schema test.

## 17. Settled during the build, 9 to 14 December

More answers from the coordinator after the safety reviews, and Roman's on 13 December. They bind every lane.

1. **Over any robots cap, the host is not read.** Nothing is cut or approximated: a robots file over 500 KiB, a body over 2 MB, a pattern over 2 KiB, more than 5,000 rules, more than 128 KiB of pattern characters, more than 100 kept groups, a piece after `*` over 250 characters, or more than 500 star rules. An address over 8 KiB is refused. The plain failure is "the robots file of <host> is too big to read safely".
2. **An issue body is built from parts** (`bodyOf`): `text` (plain text, never markdown: every ASCII punctuation mark escaped, invisible characters shown, `@`, `#`, `GH-` and `github.com/` broken), `code` (fenced, raw) and `fixed` (markdown written by code from a small set of characters, never model or web text).
3. **Only an issue the repo's owner account wrote is adopted.** `readIssue` gives the author; issues are found by their hidden marker (`findByMarker`), never by title.
4. **An act's issue carries the hash line** written by code; the hash is computed again from disk before a send. Opening an act's issue is tried at most 3 times, 24 hours apart.
5. **Code computes a proposal's outcome.** A proposal that passes code's check always goes to Roman, with the second reader's objections listed. It comes back to Merge only when the main quote is not found or cannot be read after a retry, the main claim is not a plain yes, or a rule closed for good is broken.
6. **Merge's copy of the first closed rule has no examples:** "No first contact: nothing is sent to anyone who did not open a front door to it." The second reader keeps the spec's full text. Roman may restore the bracket.
7. **Every v5 step writes its try to disk before the paid call,** its result at once, and "posted" at once. A write to `mind/state.json` in the middle of a tick replaces only `quest` (`writeQuestNow`). A failed paid call gets one try in 24 hours.
8. **A quoted number is the whole number on the page:** separators, scale words and their short forms, `%` and ranges are checked, and a part of a longer number is not a match.
9. **Trials:** the owner's `dropped` ends a trial and its powers at any poll. A review that can never be posted ends the trial after `endsOn` plus the no-answer days. The evidence line says "steps Merge marked for it".
10. **Field notes:** a search snippet is not a source. The checker gets the held lines and is told the record supports only what happened in the quest, not facts about the world. At most 2 note tries a day.
11. **A hint's answer is due in 72 hours.**
12. **The budget journal (v5 only):** each paid call is appended to `brain/budget-journal.jsonl` as it is booked; a journal that is damaged or too long closes the guard; `brain/budget.json` is written before `mind/state.json`. The wiring rules are in `lanes/C.md`, the recovery steps in `docs/ops/budget-journal.md`.
13. **The wall pattern, as Roman approved it from pictures on 13 December (#546):** seams 0.02 m wide every 1 m, 0.5 m lines that fade between 1.5 and 3 m from the eye, 0.6 strength on walls under 2.5 m wide, none on glass or glowing faces. It is not behind `v5.on`.
14. **The purpose wording, as Roman chose it on 13 December:** more insistent (the goal needs to be achieved, a daily question, a new attempt each week), with honesty stated right after it. The text is `PURPOSE_LINES` in #550; it merges after its safety review and a simulated week.

15. **Closing a proposal's issue counts as `no`** when the owner closed it by hand, in every state except a closed one or a running trial, unless an owner `yes` is newer than the close. A close made by a commit is never the owner's; the newest close is the one that counts (#542, #575). Roman may change this.
16. **`yes` and `kept` bind a version.** They count only when GitHub's time of the label is later than GitHub's time of the newest post of that proposal. `no`, `later` and `dropped` count on any version. A version sent again after another (v1, v2, then v1) is posted again, so a yes can bind it. An owner `dropped` ends a trial in trial, review or kept, and counts from Roman's answer that started the trial (#542, #547, #575).
17. **An issue that is gone** (301, 302, 307, 308, 404 or 410 while the repo itself reads) for 7 days ends its proposal or trial and its powers. Turning Issues off in Merge's repo does this to every trial. A lost token is not "gone": the repo must still read.
18. **An issue that cannot be read:** a waiting proposal fails after 14 days with failed reads on at least 10 different days, so a server that was off never fails one. A trial in review whose issue cannot be read ends at the review time plus twice the no-answer days.
19. **A quest file that does not read is never treated as empty and never overwritten.** A proposal or note file that does not parse holds only itself; the queue, the clocks, reviews and notes go on for the others. A folder that cannot be listed holds everything. No new proposal is written or sent while any proposal file does not read. A `.md` whose name is not an id is ignored, unless it parses as a proposal or note: then it counts as unreadable. Merge is told once a day, and `mind/health.json` warns "a quest file does not read: ..." (#549, #578).
20. **Field notes:** note calls are at least 12 hours apart and at most 2 a day; after 3 failed calls in a row they pause for 7 days and never stop for good; the cap of 2 published in 7 days is checked before the paid call and again before publishing. A search snippet is never a source or "found", by any path. "A quote shows only that its site says it, never that it is true. A statement that gives what a site says as a fact about the world is unsupported." is in the note prompt and the checker (#548).
21. **A number cut at a separator is cut:** "$5," is not a quote of "$5,000", and ",000" not of its second half. A kept line whose edge is a number, a separator beside a digit or a short scale ("5k") is not matched at that edge. One matcher (`proposals/match.ts`) serves the fact check, field notes and souvenirs (#573, #548).
22. **Hints:** a hint's 3 answer tries are used only by calls that were made. A hint whose tries are spent, or whose prompt was too long on 3 days, leaves the prompts and Merge is told once (#549, #578).
23. **A search that could not be counted is not made** (the count is written before the paid call). Temporary files (`*.tmp`) are never committed to a world (#569, #566).
24. **Model and web text in commit messages and work pull requests is made inert:** it cannot close issues, mention people or link issues (#572). This is in the live engine.
25. **The journal is wired into the tick** (#571): every paid call of a v5 tick is journalled as it is booked, `brain/budget.json` is written before `mind/state.json`, and Roman's money comments are booked by `ledgerStep`. Known and accepted for now: a sleep batch may be counted twice after a crash at one point (the safe direction).
26. **Powers (#576):** the act queue never knows more trials than the quest does. A proposal file counts only when its name is exactly its id; a duplicate id grants nothing; a file that cannot be opened makes every act wait; a file that opens but does not parse makes its own power wait, at most 7 days, then the power is revoked for good; a missing file revokes at once; a power ends 21 days after its trial's end day whatever the file says; after the end day each act needs Roman's own yes.
27. **No way to earn in any prompt, by test:** one word list (`apps/mind/test/ways-to-earn.ts`) is run over every v5 prompt built with neutral data. Two phrases are allowed by their exact words: "real-money prediction markets" (a closed door) and the second reader's "a front door (an entry form, a bounty, a sign-up)" (the spec's limit 1; the second reader is not Merge; Roman may remove it).
28. **Node runs the engine's `.ts` with types stripped,** so `erasableSyntaxOnly` is on (off in the viewer, which Vite bundles) and a test strips every file node runs (#574).

29. **The act queue runs in the server loop only** (#582): last in a tick's work, at most once in 5 minutes, awake or asleep, never in the Actions tick or a simulated run. Before it runs, every proposal file the tick changed is written to disk and read back; if one cannot be, the queue waits. So Roman's `dropped` stops an approved act in the same tick. The act's second reader makes no call while Merge sleeps or the budget says no. The `sending` mark must be on GitHub (act files clean, local head equal to the remote's) before anything is sent. Act and power files are written whole or not at all.
30. **The server's open web fails closed** (#584; this replaces 15.9's "unset, that one item is skipped"): with `v5.on` at the server's start and `FORKLING_PUBLIC_ADDRESSES` holding only plain public IP addresses, the server gives the open web to wander, the search, and the page reader to the fact check and the map. Without the variable, or with one entry that is not a public address, it gives none of them and `/health` says why. The addresses refused as the server's own are the listed ones joined with every public address on the machine's interfaces. No address is ever written to a log, a health file or the repo. Tinker's manuals and meme reads stay on the allowlist.
31. **Under v5 every paid call is on disk before anything else happens.** A build session's calls (turns, plan, review) are journalled as they are booked and marked with the job's id; the settle skips marked calls (#585). While git may be rewriting the world's files (`tree-busy.ts`, held by every commit and push), a session journals nothing, does not start, and does not read the budget from disk. The journal is the server's local file and is never committed (being built). The other build jobs (expand, the fallback found, a full tinker) do the same (#600): each call is journalled as it comes back, marked with its job's id, and a job that comes due while Merge is asleep or while git is busy waits (`later`) and makes no call; a job that runs into bedtime makes no further call. One rule for every build job (`builds/hold.ts`). The fast-forward's night rail watches the build worker's calls as they are made.

Roman's decisions of 14 December 2026, after the first runs with real models:

32. **Prompt wording Roman approved on 14 December 2026:** the search sentence in the wander line, with one cut: "The target is then what you want to find out." (the words "in your own words, and it is not matched with titles" are gone; the rest of the line stands as written, #590); the two map lines in `<quest-day>`; the 250-word line and the shorter-try prompt; and the caption beside a read page's lines (#591, #592).
33. **Of a page Merge read, up to 6 lines are kept: first up to 3 that speak of AI, then the page's first lines** (14 December 2026, #591). Roman chose this over first lines only: the quote the map must carry is what a place says about AI, and that is seldom at the top of a page. It does not steer what Merge wants or where it goes.
34. **A map revision costs 50 points and a proposal 160** (14 December 2026, #592). In the 7-day run with real models half of Merge's points went on six propose steps and it stopped making things; a map costs about $0.046, against the $0.16 that 160 assumes. The map has its own price (`proposeMap`) wherever a price is told, checked or taken: the propose line, the plan check and the step's start. On Sundays it is set again from the `scout` calls by the rule the other prices use; a proposal's price still comes from the `propose` and `factcheck` calls.
35. **A fast-forward on a recorded, snapshot or fake web can open no real connection** (14 December 2026, #593). Before the fix every v5 run on the recorded web, dry or real, tried a real connection for each read, to the fake resolver's address 93.184.216.34 with the page's host name: 103 attempts in the 7-day real run, all failed, and no page was read.
36. **An over-long proposal gets one shorter try a day, and code never cuts the four parts** (14 December 2026, #592).
37. **Approved as they stand (Roman, 14 December 2026, on #597):** the three reworded sentences (the 250-word line's "if that is all that is wrong with it"; the returned block's "In the revision you get the proposal back with what its check said."; the search sentence's "if one is worth reading") and the whole returned-proposal block of #594 (`<returned-proposal>` and the `returned-check` data block). **The morning plan stays on Sonnet 5.5:** `plannerModel` defaults to Sonnet, read only under `v5.on` (section 9.5, [the decision](../../decisions/2026-12-14-planner-on-sonnet-test.md)).
38. **A proposal whose main claim is word for word on its freshly read page and is supported by it reaches Roman, with what it leaves out listed at the top** (Roman, 14 December 2026; [the decision](../../decisions/2026-12-14-second-reader-omissions.md)). In the real runs the second reader sent proposals back because the page also spoke of card fees, a check of who is paid and bank payouts that the proposal did not quote. "The page says more than the proposal quotes" no longer makes the main claim partly supported. The question about the main claim is only: does the page say this, and does anything on the page contradict it. What the pages add that matters to Roman (costs, checks of who he is, limits, conditions) the second reader lists as `omissions`: at most 6, each at most 25 words and 200 characters, on one line, its own words, always data. They never send a proposal back.
39. **What still sends a proposal back** (this amends 3.2.2 and item 5): the main quote is not on its page or the page cannot be read after a retry (code, unchanged); the second reader does not find the main claim a plain yes, which now means the page does not say it or contradicts it; the second reader lists a statement of the proposal that a page contradicts (`contradicted`, new; code's reason is "the second reader found a statement in it that a page contradicts"); a rule closed for good is broken. Code decides from these fields, never from the verdict field.
40. **What Roman sees first.** When the second reader listed omissions, the "For Roman, first" part of the issue starts with code's line "The second reader passed this, and says it leaves out:" and the list in a fenced block, one thing on a line, each line starting "second reader:" (17.2: a fence shows its text raw, so it mentions nobody, links nothing and cannot be closed from inside). Line 3 stays the hash line and line 4 what a yes does. On a proposal code passed and the second reader would have sent back, the line is "The second reader says it leaves out:". With no omissions the issue is as before.
41. **What Merge is told.** The line after a proposal is sent ends, when there are omissions, with "It was sent with N things the second reader said it leaves out." (the number only). For 24 hours after the sending, while the proposal waits, the decide and morning calls carry the things in a data block (`sent-left-out`), each line the id and one thing, followed by one line of code's. A revision's check block lists them too. The second reader's words never reach a model outside a data block.
42. **A step's reason is on one line under v5** (the safety review of #597): when a plan is taken (`planStepFrom` with `oneLine`, only while `v5.on`) and again where a v5 prompt prints a reason outside a data block (propose, the map, a field note, a hint's answer). With v5 off a reason is kept as before.
43. **Roman reads each thing a proposal leaves out once** (the real run of 14 December 2026; Roman approved the prompt wording on 15 December: "I approve the reader lines"). The second reader put the same verification steps and review waits in both `romanPartMissing` and `omissions`, and the issue showed both. Both fields stay in the schema, so old check files read. The second reader is told the difference: `omissions` is what a page says and the proposal leaves out; `romanPartMissing` is what neither a page nor the proposal says about Roman's part (tax, steps nobody described), with "Do not repeat an omission here." On the issue they are one fenced block at the top, under code's line of item 40: the omission lines, then one last line "second reader, on your part: …", on one line and cut to 300 characters. The separate bullet lower down is gone. With only `romanPartMissing` the block is that one line under the same first line. It counts as one of the N things Merge is told of (item 41), and is the last line of the `sent-left-out` data block, as "about Roman's part: …": the number Merge hears is the number of lines Roman read. A returned proposal's check block is unchanged.
44. **A fast-forward that stopped at its cap before a judged day ended does not judge that day** (14 December 2026). A real run was stopped by its cap 10 seconds after its proposal passed the check (the sending is 5 minutes later), and the first row said "no checked proposal was put to Roman by day 3". The row now reads "not judged" with "the run stopped at its cap after N days" when the run stopped at its cap on or before day 3 with no proposal sent (and the same for the map when it stopped during day 1). A run that reached the end of day 3 without a sent proposal is still broken, and the run still fails for stopping at its cap.

The coordinator's decisions of 15 December 2026, under Roman's standing permission of that day ("you dont have to ask for my approval on these things every time. i trust your judgement"):

45. **v0.20.0 launches with no real adapter** ([the decision](../../decisions/2026-12-15-launch-without-a-real-adapter.md)). It launches with reading, search, proposals, trials, field notes, hints and the act queue. A real adapter is built only after Roman says yes to a proposal that needs one, for that proposal; none is built ahead, because which one is needed depends on what Merge proposes, and code never names a way to earn (spec v5 4.3). Build sessions that carry acts wait for the first real adapter. Until then an act can be drafted, checked and queued for Roman, and nothing is sent. The release and the fresh start start once everything is ready (Roman, the same day: "the live and the v0.20.0 and fresh start should start once everything is ready").
46. **A test adapter is marked, and a live server can hold none.** `Adapter.test` is `true` on the fake adapter only. `syncPowers` writes `test: true` on a power it grants through a marked adapter and never adds or removes the mark on a power already in the file. The site skips a marked power, and still skips the id `fake` for a file written before the mark. `serve.ts` gets its adapters only from `liveAdapters`, which throws on a marked adapter, so the server does not start with one. Before this the fake could not be reached in a live server either (no engine file imports it, by test, and `serve.ts` passed no adapters); the list makes that a rule in code for the day a real adapter is added.
47. **Ending a trial early costs 0 points** (the coordinator, 15 December 2026, [decision](../../decisions/2026-12-15-fresh-start-choices.md)). A propose step whose target is one of Merge's proposals on trial (`trial`, `review`, `kept`) makes no paid call and uses no daily slot (3.2.10); it was charged the price of a proposal (160). A Merge short of points must be able to leave a failing trial, which holds one of the two trial slots and its powers. A new proposal, a revision and the map cost what they did. No prompt text changed.
48. **The v5 start gives 600 start points** (the coordinator, 15 December 2026): the first session on a project that matters needs 600 in hand (the session's 300 and the plan call's limit). (From 19 December it needs 300: item 53.) They are for day 1: `migrate-fresh --day-one <date>` writes that date as `dayOne` and as the day of the start points, so the first morning is day 1 with no daily grant on top, whenever the command ran. Without `--day-one` both are the date at run time, as before.
49. **Everything ships in v0.20.0; there is no v0.19.5 first** (the coordinator, 15 December 2026). With `v5.on` off, v0.20.0 is v0.19.4 plus the live-engine fixes in the changelog.
50. **`tipUrl` is unset at launch,** until Roman has a tip account (the coordinator, 15 December 2026). The site shows no tip button without it; `migrate-fresh --v5` writes it only when `--tip-url` is given.
51. **The seed sentence** (spec 6.1.1; Roman's wording of 8 December) goes after "…and you find your own limits funny.", as the plan said, and at the end of a seed that has no such words. It is in the template's seed and the three sample worlds; `migrate-fresh --v5` adds it to a world's own seed and changes no other character. The engine's own copy (`DEFAULT_SEED`) stays without it, so a world that never had a v5 start reads as before. **The v5 start is one command** (`migrate-fresh --archive v2 --v5 --ref <tag> --start-points 600 --day-one <date>`): it also sets `v5.on` keeping the rest of the config, writes an empty `brain/credits.json` and the template's `.gitignore` where the world has none, replaces the workflows with the template's at the tag, sets `ownerName`, writes `mind/powers.json` and `mind/hints.json` as empty lists (so the quest page does not say the powers and the hints are not known), and moves `mind/reviews/` with the life. The nine labels are made by `setup-labels`. The steps are in [`docs/ops/v5-fresh-start.md`](../../ops/v5-fresh-start.md).
52. **Merge is told when its map has ways it marked worth a proposal and none is on its way** (Roman, 16 December 2026). In four real days on a clone of its world (15 December) Merge spent its propose step on redrawing the map every day and wrote no proposal, though one row was marked worth one. The morning and decide calls now carry one line of information, counted from Merge's own map: "Your map of ways has N ways you marked worth a proposal, and no proposal of yours is with Roman or on its way to him." It names no way to earn and no site, plans nothing, and is not said while the map is due, a proposal is a draft, being checked, returned, checked or waiting, or both trial slots are taken (`mapRowsWaitingLine` in `apps/mind/src/proposals/quest-day.ts`).

53. **Every build gets an Opus plan and review, sessions run on Sonnet, and Merge chooses where its trips start** (Roman, 19 December 2026; [the decision](../../decisions/2026-12-19-v5-builds-and-starting-points.md)). In the live check of day 3, Merge made 11 sketches, mostly memes and esolang jokes, and 8 Haiku build sessions with no plan and no review: a plan needed 600 points in hand, and no project was the big work or a trial. Under v5:
   - Every project matters (8.6), and its plan is bought whenever the session can start (300 points). What the plan cost comes off the session's points and its start minimum.
   - `builderModel` defaults to Sonnet (1.3).
   - No front pages are read in the morning, and no starting points or doors are offered or required. The wander line says where a trip starts is Merge's to choose.
   - The plan prompt does not offer memes (the `<sketches>` block). A sketch may still be one.
   - With v5 off nothing changes.

**Before `v5.on` is set anywhere:** the purpose (#550) merged after a simulated week Roman has seen; the other build jobs' calls journalled and the journal out of git (lane C, in progress), and at the fresh start one `git rm --cached brain/budget-journal.jsonl` if Merge's repo tracks it; Merge's own copy of `mind.yml` updated at the fresh start, so it stops committing `*.tmp`; `FORKLING_PUBLIC_ADDRESSES` set on the server to its public IPv4 and IPv6 addresses; a separate GitHub account for Merge before any real adapter (the act issue's author is checked against the repo's owner, so a token of another account fails every act closed); `PrivateTmp=yes` on the mind's systemd unit (a server change, Roman's go); a 35-day v5 dry run that passes. A rollback of a v5 engine to one older than #576 needs `unreadableSince` removed from the powers file. Done since 13 December: the issue client (#554), act bodies on `bodyOf` (#565), the journal and the money reads in the tick (#571, #580), field notes (#548), hints (#549), powers (#576), the act queue in the loop (#582), the open web in the server (#584), build session calls journalled (#585), the v5 dry run's two failing rows explained and fixed in its fakes (#583).

**State of that list on 15 December 2026:** the purpose is merged (#597, after the runs with real models Roman saw); the journal is out of git (#587), and Merge's repo does not track it (checked on 15 December); the actcheck is merged (#588). The other build jobs' calls are journalled, and those jobs wait at night, in #600 (lane C; item 31). Merge's `mind.yml`, `v5.on`, the seed sentence, `brain/credits.json` and `.gitignore` are written by the one fresh-start command (item 51). Still to do, in order, in [`docs/ops/v5-fresh-start.md`](../../ops/v5-fresh-start.md): the release v0.20.0; the token's rights to issues and Actions (Roman); web search on in the Claude Console (Roman); `FORKLING_PUBLIC_ADDRESSES` and `PrivateTmp` on the server; the nine labels; a rehearsal; the fresh start itself. The separate GitHub account waits for the first real adapter. Roman's look at the starting blocklist (#511) is still open.

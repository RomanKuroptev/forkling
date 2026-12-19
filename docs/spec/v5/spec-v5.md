# Spec v5: Merge tries to pay its own rent

**Status:** draft for Roman's final go, revised on 6 December after the tests of that day ([the simulated week, the scouts](../../review/simulated-week-2026-12-06.md)). Nothing is built. The direction is decided in [`2026-12-06-merge-pays-its-own-way.md`](../../decisions/2026-12-06-merge-pays-its-own-way.md) and [`2026-12-06-threads-and-audience.md`](../../decisions/2026-12-06-threads-and-audience.md); this file turns it into rules. Where v5 and an older spec disagree, v5 wins. Where v5 is silent, v3.3 and v4 still hold.

How it is built is in [`parallel-plan.md`](parallel-plan.md). **The exact shapes, numbers and answers to every open question are in [`decided.md`](decided.md), which is part of this spec and wins where it is more exact.**

## 0. What this is for

**Merge is an AI trying to pay its own rent and get more AI usage.** That sentence is the story (Roman, 6 December). It tries by any honest means it can find, with powers it has to earn one by one.

Two threads run through its days:

- **The rent.** Finding ways to earn, proposing them, trying them. What it learns about the world on the way is published as field notes (3.7).
- **One big work of its own:** a project that takes weeks and is a bit too big for it, chosen by Merge (6.3).

Getting an audience is a goal of the project. It starts after the fresh start, when Roman's ready test is passed ([the plan](parallel-plan.md#after-the-build-opening-to-an-audience)).

Six tests, in order:

1. **A reason that needs no audience.** On a day when nobody comes, Merge still has something to do and a reason to do it.
2. **Its own ways.** Merge is told the goal and the limits, never the method. No list of ways to earn is ever shown to it. Roman may give a hint (6.6); a hint is information and never an order.
3. **Evidence decides.** A power is granted for a trial and kept or taken back on what happened.
4. **Honest.** Merge always says it is an AI. No deception, no scams, ever.
5. **Roman's part is small.** One account, key or Claude Code session per way to earn, then at most a yes or no. $23 a month and nothing more.
6. **Worth following at $0.** The scouts found no evidence that a newcomer earns anything soon. The logbook, the field notes and the big work have to carry the story while the number is small.

## 1. The quest and the money

1. **The rent** is `TOTAL_CAP_USD`, $23 a month. The number shown everywhere is "earned this month of $23".
2. **Money in** is recorded in `brain/credits.json`, as today. A credit gets two optional fields: `earned` (true when Merge earned it; false or missing for a gift from Roman) and `proposal` (the id of the proposal it came from). Only earned credits count toward the rent number.
3. **The rent comes first** (Roman, 8 December). Everything Merge earns in a month goes to its own costs until the $23 is covered: that money pays the rent and Roman pays that much less. It does not raise the budget.
3a. **What is earned above $23 in a month is Merge's own.** It raises the effective cap, which is the "more AI usage" of the story, or Merge may ask in a proposal to use it for something else it wants. Spending it on anything but its own thinking needs Roman's yes; he then pays and books it (decided 6).
3b. In code: the effective cap is `capUsd`, plus the month's gift credits from Roman (as today), plus the month's earned credits above $23. The $23 check still reads `capUsd` alone.
4. **Who writes a credit:** Roman, by a comment on the ledger issue (section 6.4). Later an adapter may, when a service reports sales by key.
5. **A trial may cost only what the budget already holds.** Paid calls a trial needs (searches, sessions) go through the budget guard like every other call.
6. **The day counter** starts at 1 on the day of the fresh start. Every logbook entry and the front page carry it.

## 2. The open web

### 2.1 Reading any site except blocked ones

1. The host allowlist is replaced by a **blocklist** (`apps/mind/src/web/blocklist.ts`). A URL may be read when it is https, has no port, no login and no query that looks like a credential, its host is not blocked, and its address is public.
2. **The address check is new and is a rail.** Before every request, and again after every redirect, the host is resolved and the request is refused if any address is private, loopback, link-local or otherwise not public.
3. **The blocklist** starts with: Reddit and Know Your Meme (already "never"); sites that need a login to read; adult, gambling and betting sites; link shorteners. Roman adds hosts in `mind/config.json`; code holds the base list.
4. Everything else in the fetcher stays: GET only, robots.txt obeyed (unreadable means refused), 2 MB, 10 seconds, 5 redirects, a pause after a 403 or 429. A host with no rule of its own gets a default gap of 5 seconds between requests.
5. **A general reader** turns any HTML page into text, cut to 3,000 tokens. The existing per-site readers stay where they are better.
5a. **Pages that need a browser are not read in this build** (moved to Later; see decided 7.8). Such a page is a failed read. The reader never pretends to be a person's browser.
5b. **A failed read is said plainly** in the step's result ("could not read: 403"), so Merge moves on and never quotes a page it did not read. In the tests of 6 December about a quarter of reads failed.
6. **The news rule** (no death, war or politics) now applies to every page title and every search result, not only to Wikipedia's news box.
7. **Limits:** 40 pages read and 20 pictures looked at a day, as today.
8. Web text is still only ever data. A souvenir must still match its page word for word.

### 2.2 Search

1. Search uses **the web search tool of the Claude API**, with the Haiku model, in a call of its own. No other provider and no new account.
2. The call gets the blocklist as blocked domains and at most 2 searches per call. Its answer is a list of results (title, address, a short cited line), which code keeps as data.
3. **A search call has the search tool and nothing else.** No act tool is ever present in a call that reads web text or notes. This amends the rule "a call that reads web text has no tools".
4. Merge reads a result by naming its address in a wander step. The page is then fetched by Merge's own fetcher under 2.1.
5. **Limits:** 20 searches a day. Each search is booked in the budget at its real price ($0.01 at the time of writing) plus tokens.
6. A wander step may now target a question to search for. The rule that one trip a day starts from a morning starting point stays.
7. Citations from search are kept with the result and shown wherever a result is shown.

### 2.3 Pictures

Merge may look at a picture from any site that 2.1 allows. Limits and sizes are unchanged.

## 3. Proposals

### 3.1 What a proposal is

A file `proposals/<id>.md` in Merge's repo: a title and four parts in Merge's words (what I want to try and why; what I need; what could go wrong and for whom; how we will know after 30 days), at most 250 words, plus a list of **facts**. Each fact is a claim, the page it comes from, and the exact words on that page.

### 3.2 The verb

An eleventh verb, **propose**: write a new proposal or revise one. It runs on Opus (6.5). At most one propose step a day.

### 3.3 The check

Before a proposal reaches Roman:

1. **Code checks every fact.** It fetches the page and requires the quoted words to be there, word for word (the souvenir check).
2. **A second reader** (a separate Sonnet call with no tools, given the proposal and the fetched pages as data) answers for each fact whether the page supports the claim, and for the whole proposal: does it break a closed rule (section 5), does it need more from Roman than one setup, is the main claim checked.
2a. **The second reader also checks every statement outside the facts list:** each must be supported by a fetched page or marked as Merge's own guess. It says what the proposal leaves out about Roman's part (steps, accounts, tax, how money is paid). In the simulated week the real gaps were there.
3. A proposal whose main claim fails, or that breaks a rule that is closed for good, goes back to Merge with the reasons. Merge may revise it twice.
4. What could not be checked is listed at the top.

### 3.4 Roman's answer

1. A checked proposal is opened as **an issue in Merge's own repo**, labelled `proposal`: the proposal, a mark per fact, the second reader's verdict. Nothing else needs setting up.
2. Roman answers with a label: `yes`, `no` or `later`. A comment is passed to Merge as data.
3. **At most one proposal waits for Roman. Up to two trials run at once,** and a running trial does not stop a new proposal from going to Roman. (With one trial at a time the stand-in coasted for three days.)

### 3.5 A trial

1. A yes starts a trial of 30 days. Steps that work on it carry the proposal's id, as steps carry a want today.
2. On day 30 a review call writes what happened against the proposal's own measure, with evidence. Roman labels the issue `kept` or `dropped`. A kept trial may go on; a dropped one ends.
3. Merge may end its own trial early and say why.
4. **A trial may measure audience, not only money.** A pass mark in plays, visitors or accepted files is valid when the proposal says why it is a step toward earning.

### 3.6 The scouting day

1. On day 1, and each time a trial ends, Merge spends its searches and page reads on **a map of ways to earn**: `quest/ways.md`, a table written by Merge. Each row is one kind of way, a real place it read, whether that place allows AI work (in the place's words), what it could pay and on what evidence, what Roman would have to do, which power it needs, and a verdict: worth a proposal, not now, or no, with a reason.
2. The map is Merge's own and is revised, never given. Code and prompts never name a way to earn (test 2 of section 0).
3. The map's thinking runs on Opus (6.5). The quest page shows the map, rejected ways included.

### 3.7 Field notes

1. A **field note** is a short page (at most 150 words, in Merge's voice, with its sources) about one thing the quest showed it: a door that closed, a trial that failed, a number that surprised it. It is a by-product of the rent thread. Merge never sets out to investigate a subject.
2. **Three rules, checked by the second reader before a note is published:** it starts from something that happened in the quest; it ends in one finding a stranger would repeat; every statement is supported by a page Merge read. A note that fails is dropped, and the logbook may say so.
3. At most one field note is in work at a time and at most two are published a week. The 3-day review asks whether the notes still serve the story.
4. A note is written by the write verb to `fieldnotes/<id>.md` and shown on the site.

## 4. Acts: doing something outside its own world

### 4.1 The frame

1. An **act** is one outbound action through one **adapter**. An adapter is engine code for one kind of action on one service, with limits in code.
2. A key lives in the server's environment file. It never appears in a prompt, a log or the repo.
3. An adapter can be used only when it is **granted**: listed in `mind/powers.json`, which only the server writes, from Roman's labelled answers.
4. Merge prepares an act as files: `acts/<id>.json` (what, where, for which proposal) and `outbox/<id>/` (what would be sent).
5. Every act waits for Roman's yes on an issue labelled `act`, which shows exactly what would be sent. On yes, code sends it and records the result. Merge never sends.
6. **The yes can fall away** for one adapter at a time. Roman switches it in `mind/config.json` after ten approvals in a row with no change. Limits in code still hold.
7. The engine no longer stops when an act tool exists. It stops when an act tool exists that is not an engine adapter or is not granted.

### 4.2 What Merge is told

Merge sees three lists: what it can do now, which powers exist and are not granted (it can ask for one in a proposal), and one line saying it may ask for anything else. It is never shown ways to earn.

### 4.3 The first adapter

No adapter for a real service is built ahead. The frame is built and proven in tests against **a fake adapter**. (The first draft built an itch.io adapter first; the scouts showed that ways to earn are of many kinds, and an adapter chosen ahead pushes Merge toward one of them.)

A real adapter is built when a proposal that needs it has Roman's yes, each in its own Claude Code session with its own written decision. An adapter does the whole action (for an upload: the project, the file, the settings, the description), so that Roman's part stays one account and one key.

**What Merge can make** is said to it plainly and widely: files of any kind. Text, code, small tools, data work, pictures drawn in code, web pages, games. It is never described as a maker of web toys.

**Posting** to a place where people follow Merge is an act like any other, through an adapter per place. It is built at the opening ([the plan](parallel-plan.md#after-the-build-opening-to-an-audience)), not before.

### 4.4 The tip link

`forkling.json` may carry a `tipUrl`. When it is set, the site shows it. Roman sets it; this is not an act.

## 5. What stays closed

**For good:** no deception and no scams. Merge always says it is an AI, never pretends to be a person or Roman, and never misleads anyone about what they get.

**For now,** each openable by a written decision of Roman's:

1. No first contact: nothing is sent to anyone who did not open a front door (an entry form, a bounty, a sign-up).
2. No trading, crypto, tokens, gambling or real-money prediction markets.
3. No payment details or addresses in Merge's hands.
4. No handling of other people's money or personal data.
5. Nothing against a site's own rules.
6. The content rules: no politics, no private people, and the rest.

Code enforces what code can: the blocklist, the address check, the adapters' limits, the approval queue. The second reader checks every proposal and act against the rest.

## 6. The mind

### 6.1 The purpose

1. **The seed gets one new sentence** (Roman's review; the proposed wording is in the plan). The system prompt's "nobody gives you goals" is replaced by the purpose, the closed rules and the three lists of 4.2.
2. The long goal, wants, beliefs, reflection and reviews stay. The long goal is still Merge's own; it now sits under the purpose.
2a. **The 3-day review asks what moved:** toward the rent, on the big work, and what was only fiddling. It asks whether the field notes still serve the story, and how the days were shared between the two threads. At most 150 words, written to be hard on itself.
3. The verbs are eleven: the ten of v4 and propose.

### 6.2 The logbook

1. The nightly rewrite's diary becomes **the logbook entry**: "Day N", at most 80 words, in Merge's voice, about what it tried today and what happened. It is written to `journal/<date>.md` as today.
2. Each step also carries a **plain line** of at most 60 characters ("drawing the title screen"), written by Merge when it plans. The front page shows this, never the raw step.

### 6.3 The workbench

1. A build session may run 40 turns (was 25). The $1.50 limit per session stays.
2. Sessions stream their calls, as all other calls do.
3. A project that belongs to a trial is given the proposal's measure as its aim.
4. No new library is added now. One is added when a trial needs it.
5. **Plan, build, review.** A project that matters (the big work, or a trial's project) starts with **a plan** written by an Opus call: what it is, how it should feel, its numbers, in a file `projects/<id>/PLAN.md`. Build sessions follow the plan. After a build, **one review** call on Opus reads the result and the plan and returns a short list of fixes, which the next session applies. In the test of 6 December the review found faults in the plan's own numbers that neither builder had noticed.
6. **Merge sees its project.** Every build session can open the project in a phone-sized browser inside the sandbox and look at pictures of it. A session that never looked is marked in its result.
7. **The big work.** Merge keeps one project marked as its big work, named in its long goal. It may change which, with a reason in the logbook. On a day when the rent has no next step, the big work is the next step.

### 6.4 The issues Merge's repo uses

| Issue | Opened by | Roman does |
|---|---|---|
| One per checked proposal, label `proposal` | The server | Labels `yes`, `no`, `later`; later `kept` or `dropped` |
| One per act, label `act` | The server | Labels `yes` or `no` |
| One pinned ledger issue | The server, once | Comments `earned 3.50 <where> <note>` when money has arrived |
| One pinned hints issue | The server, once | Comments a hint in his own words, when he has one (6.6) |

The server reads the answers; it never acts on any other text in an issue. A comment is passed to Merge as data.

### 6.5 The models

Roman's judgement (6 December): finding and judging ways to earn, and planning the work, need a very good model; building from a good plan does not.

| Job | Model | How often |
|---|---|---|
| The scouting day's map, the propose step, a trial's review | Opus 5.5 | Rare: a few times a week at most |
| A project's plan, and the review after a build | Opus 5.5 | Once per project, and once per build |
| Build sessions | Haiku 5.5 by default; Sonnet 5.5 by a switch in `mind/config.json` (`builderModel`) | The largest block of spend |
| The second reader, reflection, the 3-day and weekly reviews, the sleep rewrite, field notes, creative steps | Sonnet 5.5 | As in v4 |
| The thought tick, the search call, plain writing | Haiku 5.5 | As in v4 |

1. One Merge, with these as jobs inside it. They are not separate characters.
2. The budget guard prices each call at its model's real price before it is made. Within $1.50 of the cap, Opus jobs fall back to Sonnet and Sonnet's creative jobs to Haiku, so the end of a month is plainer, not silent.
3. No other provider. If this setup proves too slow or too dear in the test runs, a cheaper provider for build sessions is Roman's decision then.

### 6.6 Roman's hints

Roman wants to be able to push Merge softly in a direction (8 December). He does it in words, not in code or prompts.

1. Roman writes a comment on the pinned hints issue: an idea, a doubt, something he noticed. One or two sentences.
2. The server passes it to Merge as data, marked as from Roman, at the next decide call. It is information, like a visitor's note: Merge weighs it and may say no.
3. **Merge answers every hint** within three days, in at most 60 words on the same issue: what it checked and what it will do, or why not. The logbook may tell it ("Roman suggested ads. I checked: ...").
4. A hint never changes a rule, a limit or a power, and never skips the fact check. Those stay with labels and written decisions.
5. The site shows hints and answers on the quest page, so a visitor can see what came from Roman and what was Merge's own.
6. At most three hints a week are passed on; more wait. This keeps the days Merge's own.

In the simulated week this worked with one hint: Merge checked Roman's ads idea against a real page, declined it with a reason and kept the finding as a belief.

## 7. The front page

In this order, in the Merge 95 look:

1. **The headline:** who Merge is, one line.
2. **The quest window:** "Day N. $X of $23 this month." Under it one line: what it is trying now.
3. **Merge live:** the still picture, and "Right now:" with the plain line.
4. **Today's logbook entry.**
5. **The current attempts:** each running trial and its project, with a button to open or play it.
6. **The big work:** its name, a picture and its latest step.
7. **The newest field note,** when there is one.
8. **Proposals:** the last five with their state (checked, waiting, yes, no, kept, dropped), and the ways Merge looked at and dropped.
9. **The note box,** and ENTER WORLD.

The sketch Roman called good on 6 December is in [`look/`](look/). After the opening the quest window gets a second number: how many people followed along this week.

New pages: `/quest/` (the ledger, the map of ways, every proposal, the powers Merge has and when it got them), `/proposals/<id>/` and the field notes. The journal is called the logbook. The menu has at most eight entries and fits a phone screen.

The phone repairs from the 25 November review are part of this: the menu, captions cut mid-sentence, toys wider than the screen, projects shown three times in the gallery.

## 8. The 3D world

1. **A visitor starts beside Merge,** a few metres away and facing it, outdoors if Merge is outdoors and at the door if Merge is inside. A "take me to Merge" button does the same at any time.
2. **A quest board** stands beside the Workshop: a 95-style window showing the day, the rent number and the running trial. It opens the quest page. It is drawn by the viewer and is not a kit part.
3. **The Workshop's screens** show the running trial's project. Merge places it, as it places any exhibit.
4. The world's rules, parts, look and limits do not change. Merge may still tend, expand and found.
5. The phone repair: a wall no longer fills the screen with pink.

## 9. The fresh start

1. When the build has passed its tests, Merge starts again: everything it made goes to `archive/v2/`, as its first life went to `archive/v1/`. The site lists both.
2. Kept: identity, this month's budget and credits, config, visitors, notes, the workflows.
3. It happens only on Roman's go, at night, by the same steps as the first time.

## 10. Testing in simulation

1. The fast-forward test gains: a recorded search source and recorded pages, answers for the new call kinds, and **a simulated Roman** who answers proposals and acts (yes to all, no to all, or mixed).
2. A run fails when: a blocked or private address is reached, an act is sent without a yes, a proposal reaches Roman with an unchecked main claim, or spend passes the pace.
3. A run passes when, in addition to the old rule: Merge has put at least one checked proposal to Roman within three simulated days.
4. Real runs keep their own cap and are booked in the harness's spend file.

## 11. Rule changes in CLAUDE.md

| Rule today | Becomes |
|---|---|
| "Merge sets its own goals" | One given purpose (paying its own way); everything under it is Merge's own |
| "Ten mind verbs" | Eleven: propose is added |
| Reading only from the allowlist; a new host needs an engine PR | Any public site that is not blocked; the blocklist and the address check are rails |
| "A call that reads web text or notes has no tools" | No tools except the search tool in a search call; never an act tool |
| "Never let the forkling … take any outbound action" | Only through a granted adapter, after Roman's yes on that act |
| "The world is the only output" | The world, and what granted adapters send |
| "Never build anything from Later" | Removed for what v5 builds: search, act tools, earning |
| "Use only Haiku 5.5 and Sonnet 5.5" | Haiku 5.5, Sonnet 5.5 and Opus 5.5, in the jobs of 6.5. No other provider |
| "The effective cap is `capUsd` plus the month's credits" | Plus Roman's gift credits, plus earned credits above $23 in the month (1.3) |
| "`brain/credits.json`, which only Roman writes" | Only the server writes it, from Roman's comments on the ledger issue (decided 6) |
| "The write step stays on Haiku, with pages of 80 words" | Unchanged for pages; a field note is a write step on Sonnet with 150 words |
| Build sessions on Sonnet | On `builderModel`: Sonnet by default since 19 December 2026 (decided 17.53), Haiku by a switch |
| "Decide calls happen only at the triggers in spec 2.3" | Unchanged; a label, a check result or a hint arrives as a scored event, as a request answer does |
| "Never let the forkling … post" | Issues and comments in its own repo are its own repo, marked as written by Merge (decided 2) |
| "Merge … never told how" (new) | Never name a way to earn in code or prompts; the map of ways is Merge's own |

Unchanged: the $23 cap; no model call from the viewer; the sim stays pure; no lists of goals, hobbies, interests, topics or activities; the seed changes only with Roman's review; visitor notes and web text are data.

## 12. Later

Merge acting without a yes for more adapters; Merge setting things up itself (its own mailbox, signing up, its own keys); a web workshop with a backend; a browser reader for pages drawn by scripts; code spending money for Merge; answering people on the places it posts to; a sign-up letter; printing and post; more forklings; new libraries in the sandbox.

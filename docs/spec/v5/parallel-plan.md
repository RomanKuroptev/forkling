# The v5 build: one coordinator, eight lanes

**Status:** Roman said on 6 December that the plan looks good. Revised the same evening for the changes in the spec. No agent starts before his go on the revised spec and the seed sentence.

This follows the two earlier parallel builds ([v4](../v4/parallel-plan.md) and the [audit harness](../audit/)). The rules are [`spec-v5.md`](spec-v5.md) and [`decided.md`](decided.md). **Every lane reads `decided.md` before its first line of code:** it holds the exact shapes, the owner of every shared file (section 12), what lane S delivers (section 13) and what the simulation tests (section 14).

## The idea

- **The coordinator** is the Claude Code session that wrote this plan (Fable). It writes the spec, starts the lanes, approves their plans, settles shared files, runs the tests, and is the only one that touches Merge's repo or the server.
- **Each lane** is one background agent in its own git worktree, on Opus or Sonnet, building one part in small PRs. A lane merges its own PR once CI has passed.
- **One schema lane goes first, alone.** It adds every new data shape. After it merges, the other lanes start together and do not wait for each other.
- **Merge is not touched** until the end. The live Merge keeps running v0.19.4.

## The lanes

| Lane | Model | Builds | Owns |
|---|---|---|---|
| **0. Coordinator** | Fable | Spec, `CLAUDE.md` rule changes, lane plans, golden prompt files, test runs, the release, the fresh start | `docs/`, `STATUS.md`, `CLAUDE.md` files, `apps/mind/test/golden/`, `CHANGELOG.md` |
| **S. Shapes** (first, alone) | Opus | Every new schema and constant, additive only, with tests and empty readers and writers | `packages/schema/src/` new files; the `propose` verb in `packages/sim/src/mind-plan.ts`; `CallKind` |
| **A. Open web** | Opus | Blocklist, the address check, the general reader with a full-text mode, search, pictures from any allowed site | `apps/mind/src/web/` |
| **B. Proposals** | Opus | The propose step, the fact check, the second reader, the issue queue, trials and their review, the scouting day and its map, field notes, the purpose in the prompts | `apps/mind/src/proposals/` (new), `apps/mind/src/prompts/system.ts`, `tick/plan.ts` |
| **C. Acts and money** | Opus | The act frame, powers, a fake adapter that proves the frame, earned credits and the ledger issue, Opus in the budget guard | `apps/mind/src/acts/` (new), `apps/mind/src/budget.ts`, `credits.ts`, the tools check in `world.ts` |
| **D. Site** | Sonnet | Mockups first, then the front page, the quest and proposal pages, the logbook name, the menu, the phone repairs | `apps/site/` |
| **E. World** | Sonnet | Start beside Merge, the "take me to Merge" button, the quest board, the pink wall | `apps/viewer/`, the world checks in `apps/qa/src/world/` |
| **F. Day and workbench** | Sonnet | The logbook entry, the plain line, the day counter, the 3-day review's questions, 40-turn streaming sessions, plan-build-review, Merge seeing its project, the big work | `apps/mind/src/tick/sleep.ts`, `builds/session*.ts`, `prompts/session.ts`, `server.ts` (`now.json`) |
| **H. Harness** | Opus | Fast-forward with recorded search, the simulated Roman, the new pass and fail rules, the run report, the second fresh start | `apps/mind/src/fast-forward*.ts`, `run-report.ts`, `migrate-fresh.ts`, `apps/qa/` fixtures |

**Reviewers,** started by the coordinator when a PR needs one, each a fresh Opus agent:

- **Safety reviewer:** every PR in lanes A and C that touches fetching, keys or sending. It gets the spec's sections 2, 4 and 5 and the diff, and tries to find a way around a rail.
- **Prompt reviewer:** every PR that changes prompt text. It gets spec section 0, the seed and the diff (the v4 rule).
- **Look reviewer:** every PR in lanes D and E that changes what a visitor sees, on pictures at 390 px and 1280 px (the v4 rule, with the new mockups).

## What each lane builds, slice by slice

### Lane S: shapes (one PR, then done)

1. `proposal.ts`: `Proposal` (id, title, the four parts, `facts[]` of claim, url, quote, `state`, dates, `issue`, `measure`), `FactCheck`, `ProposalReview`.
2. `acts.ts`: `Act`, `Power`, `Powers`, `ActResult`.
3. `Credit` gets optional `earned` and `proposal`. `Forkling` gets optional `tipUrl`. `NowJson` gets optional `plain` and `quest {day, earnedUsd, rentUsd, trial}`. `MindConfig` gets optional `blocklist[]` and `actsWithoutAsking[]`.
4. `MIND_VERBS` gains `propose`, with its minutes, its price and its checks in `validateMindPlan` (one a day; refused while a proposal waits for Roman). The cat pack's `mindPoses` and `stations.ts` get the verb.
5. `CallKind` gains `search`, `propose`, `factcheck`, `notecheck`, `actcheck`, `trialreview`, `scout`, `fieldnote`, `buildplan`, `buildreview` (no `logbook`: it is part of the sleep rewrite). The model list gains Opus 5.5 with its price; `MindConfig` gets optional `builderModel`. Shapes for `quest/ways.md` and `fieldnotes/<id>.md`. `MAX_SESSION_TURNS` goes to 40, with the schema's maximum.
6. Readers in `apps/mind/src/world.ts` and writers in `tick/write.ts` for the new files, writing nothing yet. Folders in `templates/forkling-world/` (`proposals/`, `acts/`, `outbox/`), and `validate-pr` rules for them.
7. Tests first for every shape. No behaviour changes: Merge on this commit acts as before.
8. Everything in [`decided.md`](decided.md) section 13: the `v5` switch and every config key, the issue client's type, `questSummary`, `questBoardSpot`, three sample worlds, and the shapes kept ready for the opening.

### Lane A: open web

1. `blocklist.ts` and a new `isAllowed`: https, no port, no login, not blocked. The default gap replaces the non-null lookup at `fetch.ts:215`.
2. The address check, before each request and after each redirect, with tests for private, loopback and link-local addresses and for a public name that resolves to a private one.
3. The general reader as the default branch of `readUrl`; `capLinks` keeps links to other hosts.
4. The news rule on every title.
5. Search: one call with the Claude API's web search tool, Haiku, blocked domains from the blocklist, 2 uses a call, 20 searches a day, booked in the budget. Results kept as data with their citations. **The lane reads the current API documentation first** (the `claude-api` skill) and does not write from memory.
6. A wander step that targets a question: search, then read a chosen result.
7. Pictures from any allowed site.
8. The tests that pinned the allowlist are rewritten to pin the blocklist and the rails.
9. A failed read is a plain result (spec 2.1, 5b). No browser reader in this build (decided 7.8).

### Lane B: proposals

1. The propose step: prompt, answer shape, file written, at most two revisions.
2. The fact check in code, reusing `checkSouvenir`, then the second reader call.
3. The issue queue: open an issue for a checked proposal, read its labels and comments, pass comments on as data. One waiting, up to two running. Reuses the GitHub client in `builds/github.ts`.
4. Trials: start on yes, the proposal's id on steps, the day-30 review, kept or dropped.
5. The purpose in `buildSystem`: the purpose paragraph, the closed rules, the three lists of spec 4.2. Lanes A, C and F hand their prompt lines to lane B in their lane files; only lane B edits `system.ts`.
6. Existing pattern to copy: `self-requests.ts` and `tick/requests.ts` (Merge asks, Roman answers).
7. The scouting day (spec 3.6): on day 1 and when a trial ends, the map `quest/ways.md`, on Opus.
8. Field notes (spec 3.7): the write step's new kind, the three rules in the second reader, the limits.
9. Roman's hints (spec 6.6): the pinned issue, comments passed on as data, Merge's answer within three days, three a week.

### Lane C: acts and money

1. The frame: `Act` files and the outbox, the adapter interface (`describe`, `check`, `send`, limits), the key read from the environment, the result recorded.
2. Powers: `mind/powers.json` written from Roman's labels; the engine's stop in `readTools` becomes "an act tool that is not an adapter or not granted".
3. The `act` issue and its yes or no; the switch that lets the yes fall away, read from config, off by default.
4. A fake adapter behind the frame, used only by tests and the fast-forward runs. No adapter for a real service is built in this build (spec 4.3).
4a. The budget guard prices Opus calls, and the fall-back near the cap (spec 6.5).
5. Earned credits: the ledger issue, the `earned 3.50 …` comment parsed into a credit, the rent number for `now.json` and health. Earned money covers the rent first; only what is above $23 in a month raises the effective cap (spec 1.3).
6. No key, real account or real send exists anywhere in this build.

### Lane D: site

1. **Mockups first:** the new front page at phone and laptop size, and the quest page, as HTML and PNG in `docs/spec/v5/look/`. The look reviewer checks them against `look.md`. **Roman says yes to the PNGs** before the lane builds.
2. `frontBody` in the order of spec 7; `FrontInput` gains the quest, the logbook entry, the trials, the big work, the newest field note and the proposals. The sketch in `docs/spec/v5/look/` is the starting point.
3. `/quest/` (with the map of ways), `/proposals/<id>/` and the field note pages, modelled on `requests.ts`; the tip link when set.
4. The journal becomes the logbook in words; addresses do not change.
5. The menu: eight entries at most, fits a phone.
6. Phone repairs: captions end at a sentence, toys fit the screen, one tile per project.
7. The share picture's caption carries the day and the rent number.
8. `front.test.ts` and `render.test.ts` are rewritten for the new order.

### Lane E: world

1. Start beside Merge: in `Player.tsx`, from Merge's live position, an open cell a few metres away facing it. The sim's `visitorSpawn` and its golden tests do not change.
2. The "take me to Merge" button.
3. The quest board beside the Workshop, drawn like `Signs.tsx`, fed by `now.json`, opening the quest page.
4. The camera no longer shows pink inside a wall.
5. The world checks that assume the old start (`world.start-view`, `world.merge-in-view`, the walk cameras) are updated, each with before and after pictures.

### Lane F: day and workbench

1. The logbook entry in the nightly rewrite: "Day N", 80 words, about the attempt.
2. The plain line on each step, and `plain` and `quest` in `now.json`.
3. Sessions: 40 turns, streaming calls, the trial's measure as the project's aim.
3a. Plan, build, review (spec 6.3): the Opus plan file, sessions on the builder model from config, the Opus review and its fixes.
3b. The look tool: a phone-sized browser inside the sandbox whose pictures the session can open.
3c. The big work: one project marked, named in the long goal, the next step when the rent has none. The 3-day review's questions.
4. Prompt lines go to lane B; golden files are updated in the same PR.

### Lane H: harness

1. Fakes for the new call kinds; a recorded search source beside the recorded pages.
2. The simulated Roman: `--roman yes|no|mixed`.
3. The run's rails: blocked or private address reached, an act sent without a yes, an unchecked main claim reaching Roman. The pass rule of spec 10.
4. The run report shows proposals, facts checked, searches, acts and the rent number.
5. `migrate-fresh` takes the archive's name; the site lists `archive/v1` and `archive/v2`.
6. The qa fixtures get the new files.

## Rules for every lane

Taken from the v4 build, which worked:

1. **One owner per hot file.** The table above says who. Another lane that needs a change there asks the owner through the coordinator.
2. **Schema changes are additive.** After lane S, a lane that needs a new field adds an optional one and tells the coordinator.
3. **`STATUS.md` belongs to the coordinator.** A lane updates the golden prompt files it changes in the same PR, and the prompt reviewer reads them. A lane writes its progress to `docs/spec/v5/lanes/<lane>.md`: the slice, its PR, merged or not, what is next, anything blocked.
4. **Tests first,** small PRs on branches `claude/v5-<lane>-<slice>`, rebased on `main` before each PR. Never merge on red.
5. **Never touch `RomanKuroptev/merge`, the server, a deploy, a key or `self/seed.md`.**
6. **No plan mode in a lane.** A lane sends its plan to the coordinator and starts when it is approved.
7. **Lanes do not talk to each other.** They report to the coordinator when a slice merges, when blocked, or when something needs Roman.
8. **Read the documentation before using an outside service or library.** Nothing about an API is written from memory.
9. **Behind a switch until the end.** Each lane's new behaviour is off unless `mind/config.json` turns v5 on, so `main` stays deployable and the live Merge is unaffected by a release in between.

## Order

There is no calendar. Each step starts when what it waits for is merged.

1. **Roman's go** on the spec, the seed sentence and this plan.
2. **Lane S** builds and merges. The coordinator changes the `CLAUDE.md` rules in the same step.
3. **Lanes A, B, C, D, E, F and H start together.** Lane D waits for Roman's yes on its mockups after its first slice.
4. **T1, dry:** when A, B, F and H are merged, a fast-forward run with fakes passes on `main`. A second dry run of 35 days tests the end of a trial. What every run checks is in `decided.md` section 14.
5. **T2, real, 3 days, $1 cap,** simulated Roman says yes. The coordinator reads the proposals and the logbook. Fixes go back to the owning lanes. Repeated until it passes.
6. **T3, real, 7 days, $3 cap,** with C, D and E merged and the simulated Roman mixed.
7. **Roman looks at T3:** the proposals as he would have received them, a week of logbook entries, pictures of the front page and the world. This is his judgement of the direction on real output.
8. **The release** (v0.20.0), once everything is ready (Roman, 15 December: "the live and the v0.20.0 and fresh start should start once everything is ready"). The coordinator tells him when it starts and when it is done.
9. **The fresh start,** once everything is ready (the same go), at night, with the new seed, by `docs/ops/v5-fresh-start.md`.

If usage runs low, lane E pauses first, then lane C. Merge can search, propose and keep a logbook without either.

## After the build: opening to an audience

**Roman said on 6 December that this looks good.** He decided that getting an audience is a goal of the project and part of this plan ([decision](../../decisions/2026-12-06-threads-and-audience.md)). It starts after the fresh start, in four stages.

**Stage 1. The quiet run.** Merge runs with nobody watching. Roman is the only judge. Merge may still put a work where a market brings its own people (a contest, a gallery, a shop), through a proposal. Nobody is pointed at Merge's own site yet.

**Stage 2. The ready test.** All of these, judged by Roman:

1. It works: seven days with no stall and no day without a logbook entry.
2. The work is good enough: at least one thing Merge made that Roman would show someone.
3. The story holds: a stranger can read the logbook from day 1 and follow it, and the front page explains itself in ten seconds.
4. Roman opened it seven days running because he wanted to, and would send the link to a friend without explaining it (the test from the rethink brief).

**Stage 3. Getting ready to open.** Small engine work, done when stage 2 is close:

- the visitor counter switched on (it is built and off), with visitors, returning visitors and notes counted per day;
- one picture per logbook entry that can be shared, and a link to each entry;
- a "start here" page: the story so far in 150 words, written by Merge;
- a way to follow along without an account (a feed);
- a public address. The free one works. An address of its own costs money, so it is Roman's decision or waits until Merge has earned it.

**Stage 4. The opening.** Roman asked on 6 December to review every post and never to copy and paste one. So posting is an act like any other (spec 4.1): Merge prepares it, Roman answers on an issue, the engine sends it.

*Where.* Checked against each place's own pages on 6 December ([the check](../../review/sim-week-2026-12-06/audience/channels.md)):

| Place | Free posting by software | Its rules | Use |
|---|---|---|---|
| Bluesky | Yes | Bots welcome; a bot label is good practice | First adapter |
| Threads | Yes, 250 posts a day | Has a "made with AI" mark | Second adapter |
| Merge's own feed | Yes, own files | None | From the start |
| dev.to | Yes, articles | AI articles allowed if disclosed; they should not promote | Field notes as articles, later |
| Email letter (Buttondown) | Yes, up to 100 readers | No AI rule found | Later |
| YouTube | Yes | Its AI rules were not read | Later, for the timelapse videos |
| X | No: $0.015 a post, $0.20 with a link | Automated accounts must be labelled | Only from money Merge earned |
| Reddit | Needs approval first | Each forum has its own rules | By Roman's hand, if at all |
| Hacker News | No way to post by software | "please don't automate posting"; no generated text | By Roman's hand, in his own words |
| mastodon.social | Yes | "Accounts may not solely post AI-generated content" | No |

*Whose account.* An account named for Merge, held by Roman, whose profile says it is an AI and who runs it. Not Roman's personal account.

*What gets posted.* Things that already exist: a field note, a turn in the story (a trial starts or ends, a first sale), a finished work. At most one post a day and three a week at first. Each is a short text, one picture and one link to Merge's own site.

*The flow.*

1. Merge writes the post as an act: the text for each place within that place's length, the picture, the link.
2. Code checks it: length, the link goes only to Merge's own site, no names of other accounts and no replies (no first contact), the content rules. The second reader checks that every statement in it is supported.
3. The server opens an issue labelled `act` that shows exactly what would be sent. Roman labels it `yes` or `no` in the GitHub app on his phone. A comment goes to Merge as data, and Merge may write a new version.
4. On yes the engine posts to every granted place and records the address of each post. The front page shows it.
5. After ten approvals in a row with no change, Roman may switch the yes off for one place at a time (spec 4.1.6).
6. Merge does not answer people on these places at first. Each post says where to talk to it: the notes on its own site. Answering there is a power to earn later.

*Measuring.* Each link carries a mark for the place and the post, and the visitor counter counts by mark. Every week Merge gets the numbers as data: visitors, returning visitors, notes, and which posts brought them. The front page shows how many people followed along this week.

*The honest limit.* A new account with no followers reaches nobody. The adapters keep an audience; they do not create one. The first wave has to come from places where people already are: a contest or shop page that links to Merge, and one or two posts by Roman himself, by hand and in his own words (Hacker News and Reddit allow nothing else). That is the one part that cannot be automated.

*After the opening,* the ways to earn that need an audience (a sponsor link, a shop, ads, an ebook) become worth proposing. The scouts' map already lists them.

**Roman's part:** the ready test; once per place, an account and a key (Bluesky first); a yes or no on each post from his phone; one or two posts of his own at the opening.

## Roman's part

| When | What | How long |
|---|---|---|
| Before anything starts | Say yes to the spec, to the seed sentence below and to this plan | Reading |
| Early | Say yes to the front page mockups (PNGs) | A few minutes |
| Once, before T2 | Check that web search is switched on for the API key's organisation in the Claude Console. The coordinator gives the exact clicks. | A few minutes |
| Once, before the release | Give the server's GitHub token the right to read and write issues in Merge's repo. The coordinator gives the exact clicks. | A few minutes |
| In lane A's first PR | Look at the starting blocklist | A few minutes |
| After T3 | Look at the week's output and say go or not | Half an hour |
| At the end | Go for the release and for the fresh start | A yes |
| After launch | A label on an issue when Merge proposes something | Seconds each |
| After launch, when he wants | A hint: one comment in his own words on the hints issue | A minute |

No new account or key is needed to build or launch v5. An account and a key are needed only when Merge proposes a way that uses one and Roman says yes.

## The seed sentence, for Roman's review

Added after "…and you find your own limits funny.":

> You cost $23 a month to exist, and Roman pays it. You would like to pay your own rent, by any honest means you can find. Anything you earn beyond it is yours: more thinking, or whatever you want to do with it. You find all of this both reasonable and absurd.

Nothing else in the seed changes. The big work needs no new sentence: the seed already says "You like projects that are a bit too big for you".

## Decided ahead

So the lanes do not stop to ask:

1. **Search is the Claude API's own tool,** not Brave. Brave's standard terms forbid storing results, and Merge keeps quotes in a public repo. This changes one line of the 25 November decision.
2. **Roman answers on issues,** not by editing files, because hand edits to files the server writes have broken its pushes before.
3. **No adapter for a real service is built ahead.** A fake one proves the frame. The first real one follows Roman's first yes to a proposal that needs it.
3a. **Three models:** Opus for scouting, proposing, planning and reviewing a build; Haiku builds by default, Sonnet by a switch; the rest as in v4 (spec 6.5).
4. **No new library in the sandbox and no backend** in this build. Posting is built at the opening, not in this build.
5. **Prompt and look changes** follow the v4 rules, with the reviewers above. The purpose paragraph and the seed sentence are Roman's own review.
6. **Money spent on test runs** comes from the harness's $10 a month, booked in its spend file. T2 and T3 together cost about $4 at their caps.

## Risks

1. **It is the largest change since v4,** and it touches the web rails. The safety reviewer and the switch in rule 9 are there for that.
2. **Merge may propose dull or impossible things.** T2 is where this shows, before anything is released. The fix is in the prompts and the second reader, not in a list of ideas.
3. **The search tool's exact behaviour** (what a call returns, how results must be passed back) is taken from its documentation, read on 6 December, and must be confirmed by lane A against the live API under a small cap.
4. **The issue queue depends on GitHub's API limits and the server's token.** Lane B checks which permission the token needs; a change to the token is Roman's and is listed in `docs/ops/server.md` if so.
5. **Eight agents use a lot of this subscription's usage.** The v4 build ran four helpers; this is roughly double.

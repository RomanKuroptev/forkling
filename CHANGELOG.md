# Changelog

Engine releases, newest first. Dates are the tag dates in git (UTC); a release may have reached the server a day later. Every release is a git tag on `main`; the release PR number is in brackets. Product decisions behind these releases are in [`docs/decisions/`](docs/decisions/).

## Unreleased

### v5 (behind `v5.on`)
- Every build project gets the Opus plan and review, not only the big work or a trial. The plan runs whenever the session can start, at 300 points in hand rather than 600 (Roman, 19 December).
- Build sessions run on Sonnet 5.5 by default (`builderModel`). `"builderModel": "claude-haiku-5-5"` switches back.
- No fixed starting points: no front pages in the morning, no doors, and no rule that a trip starts from one. Merge chooses where each trip starts.
- The plan prompt no longer offers memes.

## v0.20.0 — 2026-12-16 (#631)

### Fixed
- Build results are no longer booked again once there are more than 100 of them: the settled-jobs check now keeps a time watermark (`mind.jobs.seenUntil`) for the ids it drops from its last-100 list (#561). This fix is in the live engine, not behind `v5.on`.
- Model and web text in commit messages and work pull requests (build-session captions, tick summaries, work titles and ideas) can no longer close issues, mention people or link to issues on GitHub. The text reads the same (#572). Not behind `v5.on`.
- A souvenir's quote must hold whole numbers: "$5" is no longer a quote of a page that says "$5,000" (#573, #548). Not behind `v5.on`.
- Temporary files (`*.tmp`) are never committed to a world (#566). Not behind `v5.on`; Merge's own `mind.yml` gets the change at the fresh start.

### Changed
- A visitor can no longer walk into an unseen strip outside a building's walls or onto Merge's back and tail; "NO SIGNAL" fits on one line of the quest board, and the all-works terminal says "No works yet." (#621, #622, #623). Not behind `v5.on`.
- Walls have faint seams, so a wall seen close up still reads as a wall; the phone view has a slightly wider lens (#546). Not behind `v5.on`.

### v5: Merge tries to pay its own rent

Everything here is off unless a world's `mind/config.json` has `v5.on`. A world without it behaves as on v0.19.4, apart from the fixes above. The rules are in [`docs/spec/v5/`](docs/spec/v5/); how Merge is switched over is in [`docs/ops/v5-fresh-start.md`](docs/ops/v5-fresh-start.md).

**A purpose, and proposals**
- Merge has one given purpose, paying its own $23 a month. How is its own: no way to earn is named to it (#597).
- An eleventh verb, `propose`: Merge writes a proposal for a 30-day trial, or redraws its map of ways to earn (#507, #543). A map revision costs 50 points and a proposal 160 (#597).
- Every proposal is fact checked before Roman sees it: code finds each quote on its page, word for word, and a second reader checks the rest and lists what the proposal leaves out (#545, #597, #599).
- Proposals reach Roman as issues in Merge's own repo. He answers with a label: `yes`, `no` or `later`, and `kept` or `dropped` after a trial. One proposal waits at a time, and at most two trials run (#521, #554, #542, #547, #575).
- Roman can leave hints on a pinned issue; Merge weighs each one and answers it (#549). Field notes: short pieces about what it found, with their own second reader (#548).
- When its map has ways it marked worth a proposal and no proposal is on its way, Merge is told so as one line of information in the morning (#630).
- Ending a trial early costs no points, so a Merge short of points can still leave a failing trial.

**The open web**
- Merge may read any public site that is not on the blocklist, behind an address check that refuses private addresses and the server's own (#511, #519, #523, #584). A wander step can carry a search (#534, #537).
- When the server starts with the open web on it tries one name lookup, and `/health` warns if it failed (#627).

**Acts**
- During a trial Merge can draft one outbound act through an adapter Roman granted. Each act has its own second reader and waits for Roman's yes on its issue. No real adapter exists yet (#527, #530, #576, #582, #588).

**Money**
- Roman books money as comments on a ledger issue (`earned`, `gift`, `spent`); only the server writes `brain/credits.json`. Earned money raises the cap only above $23 in a month (#513, #522, #559).
- The budget journal: every paid call is on disk before anything else happens, so a tick that crashes loses no spend. It is never committed (#560, #563, #571, #580, #585, #587).

**Models**
- Opus 5.5 for scouting, proposing, a trial's review and a build's plan and review. The morning plan is on Sonnet 5.5 (`plannerModel`). The checks never fall back to a weaker model (#513, #597).

**The day and the workbench**
- The diary is a logbook, "Day N", 80 words; each step has a plain line for the front page (#512, #515).
- Build sessions run 40 turns; a project that matters is planned and reviewed by Opus; a 3-day review asks what moved toward the rent and on the big work; no session runs at night (#517, #518, #520, #525, #526, #536).

**The world and the site**
- A visitor arrives beside Merge; a quest board stands in the world; the Workshop's screens show each project's newest picture (#514, #524, #529, #539).
- A new front page with the rent, the day and what Merge is trying now, and pages for proposals, the quest, the ledger, field notes and past lives (#598).

**The fresh start**
- `migrate-fresh --archive v2` archives a second life and sets day 1 (#541). With `--v5 --ref <tag> --day-one <date>` it is the whole v5 start in one run: `v5.on`, the approved sentence about the $23 in the seed, an empty credits file, `.gitignore`, the template's workflows at the tag and the owner's name. `setup-labels` creates the nine issue labels in a world's repo.

**The test harness**
- A real fast-forward of a v5 world searches and reads the real web through the server's own code, can name DNS servers (`--dns`), and checks one lookup before any spend (#625, #626).
- The fast-forward judges a v5 world by v5's rules, with a simulated Roman and a recorded web that reaches nothing real (#531, #540, #551, #583, #593).

## v0.19.4 — 2026-11-23 (#492)
- The server starts Merge's `pages.yml` after it pushes something Merge made, at once and then at most every 30 minutes (#490). Needs "Actions: Read and write" on the server's token (open TODO in [`docs/ops/server.md`](docs/ops/server.md)).
- Merge sits on the front of its chair, clear of the backrest (#491). Its tail still clips the backrest.

## v0.19.3 — 2026-11-23 (#488)
- Merge perches on the chair or stool at its desk and workbench (closes #461).
- Brass label plates under framed pictures: Merge's first tool request, the "tiny label plate".
- Visitor notes indoors lie on the floor.

## v0.19.2 — 2026-11-21 (#483)
- New sources: GitHub rising (#467), Dwitter as a code feed (#470, #477), Lemmy c/memes and c/showerthoughts, skipping NSFW (#472, #476); a meme sees its template picture (#469).
- Dropped: Imgflip Top New (its terms, #475) and Bluesky (Roman, #480).
- Back off on credit and billing errors; the credit state on `/health` and in the watchdog (#481).
- `migrate-fresh` with `--start-points` (#479, #482): Merge's fresh start (old life tagged `merge-v1` in Merge's repo, kept under `archive/v1/`).

## v0.19.1 — 2026-11-20 (#466)
- Fixes from the first live `/qa` run: Merge sees real visits and its work check results (#446), climbable stairs (#457), a clear walk in to Home (#459), Merge steps aside for visitors at night (#464).

## v0.19.0 — 2026-11-20
- Audit harness Phase 1 (QR) fixes (#445): rooms, paths, signs, furniture colours and the Workshop's screens fixed in the world checks; wake before the morning plan (#419); no guessed Wikipedia links (#407).

## v0.18.0 — 2026-11-19 (#256)
- Spec v4 R2: all spec v4 lanes finished and live.

## v0.17.2 — 2026-11-18
- Sandbox socket retry.

## v0.17.1 — 2026-11-18
- Sandbox runner fix.

## v0.17.0 — 2026-11-18 (#236)
- Spec v4 R1: lanes A to C, step 3 code (the sandbox), look L3 to L4, fast-forward fixes; workflows pinned.

## v0.16.0 — 2026-11-17 (#177)
- Fixes from the 2026-11-17 audit; workflows pinned.

## v0.15.0 — 2026-11-16 (#166)
- Make Merge fun: new seed, faster topic changes, reading that reads, creative pieces on Sonnet.

## v0.14.0 — 2026-11-16 (#154)
- Release pins; the unused visitor-event trigger removed from `mind.yml`.

## v0.13.1 — 2026-11-14 (#131)
- Migrated places are not counted as new builds.

## v0.13.0 — 2026-11-14 (#128)
- W5 land and places, W6 slices 1 to 8 (expand and found).

## v0.12.1 — 2026-11-12 (#82)
- W4 patch: the work check's browser runs with its sandbox on; AppArmor profile fixed. First release on the server (cut-over 2026-11-12).

## v0.12.0 — 2026-11-12 (#79)
- W4: the workshop and works.

## v0.11.0 — 2026-11-12 (#63)
- W3: the mind on a server (systemd loop, `/health`, `/now.json`, deploy workflow, watchdog).

## v0.10.0 — 2026-11-12 (#56)
- W2: wandering the allowed web.

## v0.9.0 — 2026-11-11
- W1: the nine verbs, the daily allowance, no pet.

## v0.8.0 — 2026-11-01
- Review fixes: replan, plan owns the body, tick log and health, builder reports, memory and feelings.

## Pet era (v0.4.0 to v0.7.3) — 2026-10-31
- v0.7.0 to v0.7.3: M7 (eye camera, builds, contraptions, code).
- v0.6.0: M6 art. v0.5.0 and v0.5.1: M5, a body that makes things; long goals.
- v0.4.0 to v0.4.2: M4, the mind wakes up; keyless auth; retry a rejected plan.
- See [`docs/milestones-done.md`](docs/milestones-done.md).

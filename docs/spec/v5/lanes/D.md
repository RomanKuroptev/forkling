# Lane D: site

Roman approved the mockups on 14 December 2026 with eight changes ([the decision](../../../decisions/2026-12-14-site-mockups.md)). Everything below is behind `v5.on` in the world's `mind/config.json`: a world without it gets the v4 site, byte for byte. The site never calls a model and shows only what is in the world's files; a missing file is said to be missing.

## The slice plan

| # | Slice | Pages | Reads | Its test |
|---|---|---|---|---|
| 0 | Mockups (done, #510) | `docs/spec/v5/look/mockups/` | the sample worlds | Roman's yes |
| 1 | **Front page (done, this PR)** | `/` | `forkling.json` (name, `dayOne`, `tipUrl`, `ownerName`, the plain line, asleep), `mind/config.json`, `brain/credits.json`, `proposals/*.md`, `journal/*.md`, `mind/goals.json`, `projects/*/project.json`, `self/about.md` or `self/page.md`, `notes/` | `v5-front.test.ts`: the three days word for word, `quest.json` equal to the sample's `now.json`, every missing file, escaping, no dead link. `v5-off.test.ts`. `browser/v5-phone.test.ts` |
| 2 | **Proposal pages (done, this PR)** | `/proposals/`, `/proposals/<id>/` | `proposals/<id>.md`, `proposals/<id>.check.json` | `v5-proposals.test.ts`: marks per fact, left out, contradicted, sent back, what is never shown, no check, a mark never borrowed |
| 3 | Quest page, short | `/quest/` | credits, proposals, projects, `mind/powers.json` | The numbers equal `questSummary`; trials show title, measure, day N of 30 and project; PLAY only after the work check; links to slices 4 and 5; the front page's links turn on |
| 4 | The map of ways; hints and answers | `/quest/ways/`, `/quest/hints/` | `quest/ways.json`, `mind/hints.json` | Every row with its verdict, dropped ways included; "page not read"; an unanswered hint says so; all of it escaped |
| 5 | The ledger | `/quest/ledger/` | `brain/credits.json`, `brain/budget.json` | Earned amounts and where from; gifts as one monthly total; no free notes; months in Stockholm time; no file, no number |
| 6 | Field notes; the small rows on the front page | `/fieldnotes/`, `/fieldnotes/<id>/`, `/` | `fieldnotes/*.md`, `mind/goals.json` (`long.project`), projects | Only published notes; sources as "<host> says" quotes; the trial, big work and newest note rows are one line each and hidden when empty |
| 7 | The logbook in words; the share picture | `/journal/` (addresses unchanged), `og/` | `journal/*.md` | "Logbook" and "Day N" in titles; the picture's caption has the day and the rent; the today.txt cards are gone under v5 |
| 8 | The menu of eight; phone repairs; past lives; the stamps | every page | `archive/v1`, `archive/v2` | Eight entries that fit a phone; a caption ends at a sentence; a toy fits the screen; one tile per project; eleven stamps |
| 9 | The 390 px check on every page; the world still | all | the built site | No page of the three samples is wider than 390 px, in CI; `frontPicture` returns a still when a build step makes one |

Order: 3, 4 and 5 next (the front page's links wait for them), then 6, 7, 8, 9.

## What slices 1 and 2 chose

- **The owner's name** is `ownerName` in `forkling.json` (one word of letters; "Roman" without it). Lane D's own additive schema field (decided 16.13), tested in `packages/schema/test/owner-name.test.ts`. `/requests/` reads it too.
- **The v5 styles are a file of their own** (`v5.css`, from `apps/site/src/style5.ts`), linked only from v5 pages, so `style.css` does not change.
- **`front5.js`** is `front.js` with one change: the live line is the plain line from `now.json`, or "busy".
- **The site writes `quest.json`** at its root (decided 15.13).
- **A link is drawn only to a page the build wrote** (`links` in `FrontV5Input`), so "The whole ledger" and the quest link appear with their slices.
- **Stamps:** `checking` shows DRAFT and `review` shows ON TRIAL, as in the mockups: eleven stamps for thirteen states.
- **A fact's mark** is shown only when the check was of the same page address; a proposal in `draft` or `checking` says its marks may be of an earlier wording. The site does not compare the check's hash with the text (the hash function is lane B's, in `apps/mind`).

## Needs from other lanes

- **Coordinator, `ci.yml`:** the `browser` job needs one more line, `pnpm vitest run apps/site/test/browser`, with `FORKLING_BROWSER=1`. Until then the `check` job runs these tests with whatever Chrome the runner has and they pass without checking when there is none.
- **Lane B, for information:** the site holds a copy of `LEFT_OUT_LINE` and `LEFT_OUT_LINE_RETURN`; a test reads `apps/mind/src/proposals/queue.ts` and fails if they drift.
- **Lane S, for information:** `questSummary` writes "waiting for Roman" into `trying`. The site builds that line itself from the owner setting; the viewer's board and `now.json` still say "Roman".
- **A build step for a still of the world** (Merge's own workflows): not started, nobody's yet.

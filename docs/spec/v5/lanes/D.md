# Lane D: site

Roman approved the mockups on 14 December 2026 with eight changes ([the decision](../../../decisions/2026-12-14-site-mockups.md)). Everything below is behind `v5.on` in the world's `mind/config.json`: a world without it gets the v4 site, byte for byte. The site never calls a model and shows only what is in the world's files; a missing file is said to be missing.

## The slice plan

| # | Slice | Pages | Reads | Its test |
|---|---|---|---|---|
| 0 | Mockups (done, #510) | `docs/spec/v5/look/mockups/` | the sample worlds | Roman's yes |
| 1 | **Front page (done, #598)** | `/` | `forkling.json` (name, `dayOne`, `tipUrl`, `ownerName`, the plain line, asleep), `mind/config.json`, `brain/credits.json`, `proposals/*.md`, `journal/*.md`, `mind/goals.json`, `projects/*/project.json`, `self/about.md` or `self/page.md`, `notes/` | `v5-front.test.ts`: the three days word for word, `quest.json` equal to the sample's `now.json`, every missing file, escaping, no dead link. `v5-off.test.ts`. `browser/v5-phone.test.ts` |
| 2 | **Proposal pages (done, #598)** | `/proposals/`, `/proposals/<id>/` | `proposals/<id>.md`, `proposals/<id>.check.json` | `v5-proposals.test.ts`: marks per fact, left out, contradicted, sent back, what is never shown, no check, a mark never borrowed |
| 3 | **Quest page, short (done, #598)** | `/quest/` | credits, proposals, projects, `mind/powers.json` | The numbers equal `questSummary`; trials show title, measure, day N of 30 and project; PLAY only after the work check; links to slices 4 and 5; the front page's links turn on |
| 4 | **The map of ways; hints and answers (done, #598)** | `/quest/ways/`, `/quest/hints/` | `quest/ways.json`, `mind/hints.json` | Every row with its verdict, dropped ways included; "page not read"; an unanswered hint says so; all of it escaped |
| 5 | **The ledger (done, #598)** | `/quest/ledger/` | `brain/credits.json`, `brain/budget.json` | Earned amounts and where from; gifts as one monthly total; no free notes; months in Stockholm time; no file, no number |
| 6 | **Field notes; the small rows on the front page (done, #598)** | `/fieldnotes/`, `/fieldnotes/<id>/`, `/` | `fieldnotes/*.md`, `mind/goals.json` (`long.project`), projects | Only published notes; sources as "<host> says" quotes; the trial, big work and newest note rows are one line each and hidden when empty |
| 7 | **The logbook in words; the share picture (done, #598)** | `/journal/` (addresses unchanged), `og/` | `journal/*.md` | "Logbook" and "Day N" in titles; the picture's caption has the day and the rent; the today.txt cards are gone under v5 |
| 8 | **The menu of eight; phone repairs; past lives; the stamps (done, #598)** | every page | `archive/v1`, `archive/v2` | Eight entries that fit a phone (`v5-menu.test.ts`, `browser/v5-phone.test.ts`); a caption ends at a sentence; a toy fits the screen; one tile per project; eleven stamps |
| 9 | **The 390 px check on every page (done, #598)**; the world still (left: it needs a build step) | all | the built site | No page of the three samples is wider than 390 px, in CI; `frontPicture` returns a still when a build step makes one |

Order: 6, 7, the rest of 8, 9. All done but the still of the 3D world.

## What slices 1 and 2 chose

- **The owner's name** is `ownerName` in `forkling.json` (one word of letters; "Roman" without it). Lane D's own additive schema field (decided 16.13), tested in `packages/schema/test/owner-name.test.ts`. `/requests/` reads it too.
- **The v5 styles are a file of their own** (`v5.css`, from `apps/site/src/style5.ts`), linked only from v5 pages, so `style.css` does not change.
- **`front5.js`** is `front.js` with one change: the live line is the plain line from `now.json`, or "busy".
- **The site writes `quest.json`** at its root (decided 15.13).
- **A link is drawn only to a page the build wrote** (`links` in `FrontV5Input`). "The whole ledger" and the quest link are on since slices 3 to 5.
- **Stamps:** `checking` shows DRAFT and `review` shows ON TRIAL, as in the mockups: eleven stamps for thirteen states.
- **A fact's mark** is shown only when the check was of the same page address; a proposal in `draft` or `checking` says its marks may be of an earlier wording. The site does not compare the check's hash with the text (the hash function is lane B's, in `apps/mind`).

## What slices 3 to 5 and the menu chose

- **The rent window is one component** (`rentWindow` in `front5.ts`) for the front page and `/quest/`; a test holds the two equal but for their links and the quest page's gifts line.
- **`/quest/` draws no empty window.** What is not there yet (no trial, no proposal, no map, no powers, no hint) is one line each in one window, "not here yet". `/quest/ways/` and `/quest/hints/` are written only when their file has something or does not read; `/quest/ledger/` always.
- **Missing and unreadable are two states** (`FileRead` in `quest-data.ts`): a file that does not read is never shown as an empty one.
- **PLAY** is for a project that is `done` and whose page carries the policy (`runnable`, the rule the project's own page runs it by); every other project gets OPEN.
- **A power** is shown by its adapter id ("the “file-upload” adapter"), its state (ON TRIAL, KEPT, TAKEN BACK), the day it was granted and its proposal. No file gives an adapter a name in words. The engine's test adapter (`fake`) is never shown as a power: `TEST_ADAPTER_ID` in `quest.ts`, held to `apps/mind/src/acts/fake-adapter.ts` by a test. The day-20 sample keeps its `fake` power (the mind's own tests and a prompt golden read it), so its quest page says "No powers yet".
- **The proposals window of `/quest/`** lists only the proposals that are not on trial; the ones on trial stand in the trials window. Its link still counts them all.
- **The ledger** reads `brain/credits.json` (earned rows with `source`, the day and the proposal; gifts and spent as one total a month; `note` never) and `brain/budget.json` (`spentUsd`, `capUsd`, `serverUsd`, `history`). The cap shown is decided 6.5: `capUsd` plus the month's gifts plus `capRaiseUsd`. A budget file of another month is said to be of that month. No sample world has a budget file; the picture with one is made through the schema.
- **The menu.** World is the front page (as in the mockup). Who am I is `/about/`, else `/page/`; Past lives is `/v1/`, else `/archive/`; an entry without its page is not drawn. Workshop is also the current entry on `/gallery/` and `/projects/` (one page for the three is slice 8). The pages the eight do not name are linked from the front page ("More of Merge's pages:"). Every page of a v5 world links `v5.css`, which holds the menu's styles; the icons are `icons5/<key>.svg`.
- **The time of the server's last answer** is said by `clockIn` and `liveStatus` in `front5.js` (kept as text in `front5.ts`, so the page and the test run the same lines).
- **`OMISSIONS_PUBLIC`** (`proposals.ts`) is the one switch for the second reader's list of what a proposal leaves out. Roman decided on 15 December 2026 that the list is public (decided 10.9); a line that names the owner or speaks of tax, a passport, an identity document or a bank account number is counted and not shown, whatever the switch says.

## What slices 6 to 9 chose

- **Field notes** (`fieldnotes.ts`): only a note whose state is `published` is shown; one that is being checked or was dropped leaves no word on the site. A source is "<host> says:" and the quote, with no FOUND mark, because a note's file holds no result per source. `/fieldnotes/` is not one of the menu's eight, so the front page links it.
- **The small rows** are one window on the front page, "in short", after the logbook: TRIAL (title, day N of 30, OPEN or PLAY), THE BIG WORK (the project of `mind/goals.json` `long.project`, with its latest session's caption), FIELD NOTE (the newest). No row, no window.
- **The logbook:** `/journal/` keeps its addresses. Its title and heading are "Logbook"; an entry's title is "Day N (date)", counted from `dayOne`; a date before day one, or a world without one, keeps its date. The pager names days and has "All entries".
- **The share picture** is `og/logbook.png`: the desktop face, the heading "Merge, day 20: $31 of $23 this month" (each part only when known) and the newest entry cut at a sentence end. `today.json`, `cards.js` and `og/today.png` are not written for a v5 world.
- **Past lives** is `/past/`: `archive/v2/` (pages under `/v2/`, new), `archive/v1/` (`/v1/`) and the old diary (`/archive/`), newest first.
- **The workshop** of a v5 world starts with the projects, one tile each (newest picture, state, latest caption), and links `/projects/` and `/gallery/`, which stay. The gallery has one tile a project.
- **A caption on a tile** (`caption5.ts`) is cut at 100 characters at a sentence end, else shown whole in a `<details>` box. It stands outside the tile's link.
- **A toy's frame** is scaled by `frame5.js`, loaded only on a page that has a frame: the frame stays 640 by 480 to the toy. Without script the page is as before.
- **The 390 px check** opens every visitor page of five built sites in the `browser` job.

## What the look review of 15 December 2026 changed

A look reviewer went through the 48 built pictures and found twelve things. All are fixed, each with a test.

- **One page frame** (`page5.ts`). Every page of a v5 world that was written for the v4 window (the logbook, an entry, past lives, the workshop, a project, the notes and the rest) is put into the frame of the quest pages by `framed5`, in `add` of `render.ts`: its own first heading above, one window with a lowercase file name (`logbook.txt`, `workshop.exe`, `project.exe`, `past.sav`, `notes.exe`), the icons where the front page has them. No page of a v5 site keeps the title "Logbook - Merge".
- **The short date** is `when5` and `date5` in `page5.ts`: "13 Dec, day 4", counted from day one as the rent window counts; before day one, or with none, "13 Dec 2026". A past life's days are never counted from this life's day one. An entry's own ISO date line is not shown: the date stands under the heading.
- **One day count.** The logbook's box says "Day 20" (`quest.summary.day`) and no "phases retired"; the boot screen and the about page's "alive" tile count the same days.
- **The taskbar names the section** (the menu entry, else the label the page has in the build's list of pages: "Field notes"), never one page's title. The start button does not shrink or wrap.
- **Stamps.** A trial in "in short" has the ON TRIAL stamp. A way's verdict is a stamp (WILL PROPOSE, NOT NOW, NO). On a phone (under 600 px) a stamp always has its own line above its title.
- **Window titles fit a phone:** `notes.exe` and `sources` (the ledger). A browser test holds every title on every page of five built sites.
- **The front page's columns.** When the right column is long (five or more rows in "in short" and the proposals: `NOTES_LEFT_ROWS`), the notes stand in the left column; else they end the right one. On a phone they are last either way (`order` in `v5.css`).
- **A proposal's page.** An event in "what happened" has its reason in a box only when the reason has a word its line has not (`reasonAdds`). A source's link is joined to the end of its quote and may break before a dot or a slash (`breakable`), so it starts on the line the quote ends on in every block.
- **The map of ways** says FOUND or NOT FOUND once, with no bracket that repeats it.
- **A file name in a sentence** (`<code>`) is in the page's own font on a v5 page.
- **A timelapse step's number** is written on its caption's line by the stylesheet. The white frame on the sample toy's page is the sample itself: `test/fixtures/v5/day-20/world/projects/pocket-toy/src/index.html` is a bare canvas with no script. A browser test shows the frame loads it. Nothing was added to it.

## Left

- **The still of the 3D world** on the front page (`frontPicture` in `front5.ts` is the seam). It needs a step in Merge's own workflows that renders the viewer to a picture; nothing in `apps/site` can make one.
- **A mark for a test adapter (done, #602:** `Adapter.test`, `Power.test`, `isTestPower` in the site**).** Before that the engine's fake adapter was known to the site only by its id (`TEST_ADAPTER_ID`, held to the engine's file by a test). Smallest real mark: `test?: true` on the `Adapter` interface in `apps/mind/src/acts/adapter.ts`, and a `test` flag on the power the server writes. Lane C's files.
- **The times on the pages outside the look review** (the notes, Merge's own page and its versions, the why page, trails) are still written the v4 way (`2026-12-20 10:05`). They are in the v5 frame, and `when5` in `page5.ts` is the helper to move them to.
- **The look reviewer** has seen the 48 pictures once (15 December 2026); the twelve findings are fixed (below). It has not seen the rebuilt pictures.

## Needs from other lanes

- **Coordinator, `ci.yml` (done in #598, on the coordinator's word):** the `browser` job runs `pnpm vitest run apps/site/test/browser` with `FORKLING_BROWSER=1`; a missing browser fails there. In the `check` job the tests run with whatever Chrome the runner has, and are reported as skipped when it has none.
- **Lane S, done in #598 on the coordinator's word:** the thought line in the day 1 and day 20 sample `now.json` (all three said the day 7 thought). `apps/site/test/v5-samples-now.test.ts` holds each sample's `now.json` to its own world.
- **Roman, answered on 15 December 2026:** the second reader's omissions are public, with the private lines counted; the ledger may show the budget split ([the decision](../../../decisions/2026-12-14-site-mockups.md)).
- **Lane B, for information:** the site holds a copy of `LEFT_OUT_LINE` and `LEFT_OUT_LINE_RETURN`; a test reads `apps/mind/src/proposals/queue.ts` and fails if they drift.
- **Lane S, for information:** `questSummary` writes "waiting for Roman" into `trying`. The site builds that line itself from the owner setting; the viewer's board and `now.json` still say "Roman".
- **A build step for a still of the world** (Merge's own workflows): not started, nobody's yet.

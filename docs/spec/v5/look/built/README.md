# The v5 site as built (lane D)

Pictures of the real pages, to hold beside the mockups in [`../mockups/`](../mockups/). Made by `node docs/spec/v5/look/built/build.mjs`: it builds the site (`apps/site`) from the three sample worlds in `test/fixtures/v5/` at each sample's clock and opens the pages in a browser at 390 px (2x) and 1280 px. Nothing is drawn by hand. The script fails if a phone page is wider than 390 px.

| Page | Pictures | Mockup to compare |
|---|---|---|
| Front, day 1 | `front-day1-*` | `front-day1-*` |
| Front, day 7 | `front-day7-*` | `front-day7-*` |
| Front, day 7, the waiting proposal with a 60-character title | `front-day7-longtitle-*` | the overlap in `front-day7-laptop.png` |
| Front, day 20 | `front-day20-*` | `front-day20-*` |
| A proposal on trial | `proposal-day20-*` | `proposal-day20-*` |
| A proposal with three things left out | `proposal-day20-leftout-*` | none (change 7) |
| A proposal that was sent back | `proposal-day20-sentback-*` | none (change 7) |

What differs from the mockups on purpose is Roman's list of 14 December 2026 ([the decision](../../../../decisions/2026-12-14-site-mockups.md)). What differs because it is not built yet: the menu and the desktop icons are still the v4 ones; the trial windows, the big work and the newest field note are not on the front page; "The whole ledger" and the link to the quest page appear when those pages exist (a link is drawn only to a page the build wrote).

Not from the world's files: the "LIVE" badge, the thought line and "Live from the server" come from the sample's `now.json`, which the script answers in place of the server. The left-out picture uses a copy of the day 20 sample whose check file was given three omissions through the engine's own schema, because no sample has any. The clock in the taskbar is the time the picture was taken.

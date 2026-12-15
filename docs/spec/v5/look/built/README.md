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
| The quest page, days 1, 7 and 20 | `quest-day1-*`, `quest-day7-*`, `quest-day20-*` | `quest-day20-*` (shorter by change 4) |
| The map of ways | `ways-day20-*` | the ways window of `quest-day20-*` |
| Hints and answers | `hints-day20-*` | the hints window of `quest-day20-*` |
| The ledger, day 1 and day 20 (no budget file: the cost is said to be unknown) | `ledger-day1-*`, `ledger-day20-*` | the rent window of `quest-day20-*` |
| The ledger with a budget file | `ledger-day20-budget-*` | none |
| Field notes: the list and one note | `fieldnotes-day20-*`, `fieldnote-day20-*` | `fieldnote-day20-*` (no FOUND marks: a note's file holds no result per source) |
| The logbook and one entry | `logbook-day20-*`, `logbook-entry-day20-*` | none |
| Past lives | `past-day20-*` | none |
| The workshop with the projects, and a toy on its page | `workshop-day20-*`, `toy-day20-*` | none |
| The start menu, open: the sample (six entries) and all eight | `menu-open-day20-*`, `menu-open-day20-eight-*` | `menu-open-day20-phone.png` |

What differs from the mockups on purpose is Roman's list of 14 December 2026 ([the decision](../../../../decisions/2026-12-14-site-mockups.md)). The trials, the big work and the newest field note are one line each in one window on the front page ("in short"), not windows of their own (change 2). The day 20 quest page shows no power: the sample's one power is the engine's test adapter, which is never shown. The menu shows an entry only when its page exists, so the day 20 sample has six of the eight: it has no page of Merge's about itself and no past life.

Not from the world's files: the "LIVE" badge, the thought line and "Live from the server" come from the sample's `now.json`, which the script answers in place of the server. The left-out picture uses a copy of the day 20 sample whose check file was given three omissions through the engine's own schema, because no sample has any. The browser's clock stands at the sample's clock, so the taskbar says the sample's time. `ledger-day20-budget` uses a copy of the day 20 sample with a `brain/budget.json` made through the schema (no sample has one: the server writes it while it runs), and `menu-open-day20-eight` a copy with a `self/about.md` and one day of `archive/v1/`. `past-day20` uses a copy with `archive/v1/`, `archive/v2/` and `archive/journal/`; `workshop-day20` and `toy-day20` a copy whose pocket toy is done, carries the policy and has two one-pixel pictures (the red squares).

Rebuilt on 15 December 2026 after the look review ([`lanes/D.md`](../../lanes/D.md)): every page is in the one v5 frame, and the twelve findings are fixed.

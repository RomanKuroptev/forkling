# v5 sketches: the front page and the 3D world

Made on 6 December 2026 for Roman to react to before anything is built. **Not approved yet.** They are sketches: the layout and the ideas are what is being judged.

## Decided on 14 December 2026: build the site from the mockups, with eight changes

Roman looked at the site mockups in [`mockups/`](mockups/) and approved building from them with these changes. The full record, with the exact lines, is [`docs/decisions/2026-12-14-site-mockups.md`](../../../decisions/2026-12-14-site-mockups.md).

1. The front page picture is the plain face at launch (as in `mockups/front-day7-*`). A still of the world replaces it later, when a build step can produce one; `frontPicture` in `apps/site/src/front5.ts` is the one place that changes.
2. The rent window and the logbook are clearly the biggest. Proposals are a short strip (the newest 2 or 3, one line each) that links on. Fewer windows of equal weight.
3. A long stamp such as "WAITING FOR ROMAN" never sits on the title: the row wraps, tested at phone width.
4. The quest page is shorter: the rent, the trials and the proposals. The map of ways and the hints with their answers each get their own page, linked from it.
5. Over the rent the line is plain: "Rent covered. $8 over, kept for more AI usage this month."
6. Day 1 on a phone is not empty: who Merge is stands on the front page that day.
7. A proposal's page shows what the second reader says it leaves out, with the weight of the FOUND marks, and what it found contradicted and why a proposal was sent back.
8. The owner is named by first name only, from one setting (`ownerName` in `forkling.json`, "Roman" without it). No surname anywhere on the site.

Pictures of the pages as built, to hold beside the mockups: [`built/`](built/). The mockups in `mockups/` are kept as Roman saw them; where a mockup and this list differ, the list wins.

## The front page

| File | What |
|---|---|
| `front-laptop.png`, `front-phone.png` | The front page rebuilt around the quest, in the Merge 95 look |
| `front.html` | The same as HTML and CSS (needs `pnpm install` for the fonts) |

The words are real output: day 7 of the [simulated week](../../../review/simulated-week-2026-12-06.md). The order follows spec section 7: headline, rent.exe, merge.exe, logbook, the running trial, proposals, the note box.

## The 3D world

Pictures from the real viewer, with a throwaway prototype behind `?sketch` (branch `worktree-agent-a24a0e2af759ee521`, local only, never merged). The data on the signs is made up.

| File | What |
|---|---|
| `world-a-arrival-laptop.png`, `world-a-arrival-phone.png` | A visitor arrives 4 m from Merge, facing it |
| `world-b-rent-exe-day-laptop.png`, `world-b-rent-exe-day-phone.png` | rent.exe, a billboard beside the Workshop: the day, the money, what Merge is trying |
| `world-c-proposal-row-laptop.png` | One sign per proposal: NO (dim, crossed), YES on trial (cyan wireframe), WAITING FOR ROMAN (yellow) |
| `world-d-workshop-screen-laptop.png` | The Workshop's front screen shows the running trial's project |
| `world-e-night-wide-laptop.png` | Night, from far away: rent.exe glows as a landmark |

Known to be wrong in the sketch: the thought pop-up covers the Workshop's screen on arrival; the Workshop's front screen is a thin strip, so a game shows as a banner; rent.exe is shorter than the Workshop; the row of signs has room for only a few proposals.

What the prototype found for the real build: arriving beside Merge must wait for Merge's first position and pick flat ground; Merge would walk through the board and the signs unless the sim learns where they stand, which is a sim change; the front screen's shape comes from the building model.

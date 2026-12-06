# v5 sketches: the front page and the 3D world

Made on 6 December 2026 for Roman to react to before anything is built. **Not approved yet.** They are sketches: the layout and the ideas are what is being judged.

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

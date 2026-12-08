# v5 site mockups (lane D, slice 1)

Built by `node docs/spec/v5/look/mockups/build.mjs` from the three sample worlds in `test/fixtures/v5/`. The words, numbers and states are the samples' own; the HTML is `<page>.html`, the pictures `<page>-phone.png` (390 wide, 2x) and `<page>-laptop.png` (1280 wide). The script fails if a phone page is wider than 390 px.

Not yet approved. Roman says yes or asks for changes before anything is built.

| Page | Pictures |
|---|---|
| Front, day 1 (empty) | `front-day1-*` |
| Front, day 7 (one trial, one waiting) | `front-day7-*` |
| Front, day 7 with a world still (illustration only) | `front-day7-worldstill-*` |
| Front, day 20 (two trials, big work, field note, $31, tip link) | `front-day20-*` |
| Quest page, day 20 | `quest-day20-*` |
| One proposal page | `proposal-day20-*` |
| One field note page | `fieldnote-day20-*` |
| The menu open on a phone | `menu-open-day20-phone.png` |
| The eleven stamps | `stamps-*` |

Stand-ins, not data: the picture of Tap Hop (`../game.png`) is the pocket toy's picture, and the other projects show "no picture yet" because the samples have no screenshots. The "Earlier version, day 2: sent back" line on the proposal page is invented (so is "Checked 2 times"), because the samples keep no earlier version. The power "send one entry form" stands for the sample's adapter, which is the test one (`fake`).

The picture in merge.exe is the code-drawn desktop (`share.png`, from `apps/site/src/desktop-picture.ts`). A still of the 3D world cannot be had without a new step in Merge's own workflows (no workflow takes one; the timelapse pictures are a project's own screenshots).

On day 1 "Trying now" says "scouting ways to earn" (the map is due), so it does not repeat the "Right now" line; decided 10.4 would show the plain line there, so Roman or the coordinator may want to settle which.

# Lane E: world

Lane E builds the world side of v5 in `apps/viewer/**` and `apps/qa/src/world/**`. Everything new stands only when `forkling.dayOne` is set; without it the world starts and looks as today. The pink wall fix is a bug fix and is not gated.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Arrival beside Merge, "Take me to Merge", the grid's `questBoard` flag, `world.board-path` | `claude/v5-E-arrival` | #514, polish #539 | merged |
| 2. The quest board | | #524 | merged |
| 3. The Workshop's screens | | #529 | merged |
| 4. The pink wall | | #546 | merged |

## Chosen by lane E

- `arrivalNear` takes `{merge, places, world, board}`. Outdoors it scans 24 directions at 4, 3.5, 4.5, 3 and 5 m, keeps flat open walkable cells with a clear line to Merge, and prefers the cell whose view past Merge meets the fewest buildings, then the one nearest 4 m.
- Merge inside a place: the visitor stands in the doorway, on its step 0.4 m inside the front edge, turned toward Merge (not along the door's axis), so Merge's face is in the first view (look review of #514; decided 11.4).
- Merge outdoors: among the cells 3 to 5 m away, a cell in front of Merge (its heading) is preferred over one behind it, after the cells whose view meets fewest buildings. The first view tilts down toward Merge.
- The first picture waits for Merge's first playback position, then moves; after 2 s without one the old start stays.
- `?stand=` still wins over the arrival.
- The button reads "Take me to <name>" and shows only in a dayOne world.
- `?dayOne` on the fixture world (`?world=local&fixture=6&dayOne`) sets `forkling.dayOne`, to look at all of this in a browser.
- `world.board-path` is pure (no browser): it paths between the front of every place and every other on the grid with the board blocked, and fails if a point of a path lies on the board.

## Needs from other lanes

- Coordinator, for `apps/viewer/CLAUDE.md`: the `?dayOne` fixture flag; the arrival and the button; later, the board.
- The "Take me to ..." button measures 44 by 230 px at 390 and at 1280 (measured with getBoundingClientRect on the fixture world); it was only the picture scale that made it look smaller.

## Findings (not fixed here)

- At night in the day-20 sample, Home's door and windows are dark although look.md says a lit door, window and screens at night. The "before" picture at the old start (v5 off) shows the same, so it is not caused by this lane. Not checked: whether the sample places count as neglected (no recent care), which would explain it; `?lit` shows the cared-for look. If it is a real bug it can be its own small PR.

## Slice 4: the pink wall (PR from main, not gated on dayOne)
- Decision (coordinator): fix the cause, a wall is one flat colour, not the camera. Big flat box faces (2.5 m wide or more) get faint seams every 1 m across and up, in the wall's own colour a little darker (`WALL_SEAM` in `theme.ts`, drawn in the glow material in `Places.tsx`). A big glowing pane (a glass front) gets paler mullions. The seams fade out between 5 and 11 m from the eye, so a place from afar is no busier (`wall-before-8m-1280.png`, `wall-after-8m-1280.png`). Head-on at the closest standing distance on a 390 phone: `wall-before-390.png`, `wall-after-390.png`, and at night `wall-after-night-390.png`.
- The capsule stays 0.3 m. The lens on narrow screens stays (`fovFor`, 85 degrees at 390x844).
- A window pane is flat on purpose (stood 0.4 m from one, the view is its blue). The audit check `world.flat-wall` (`apps/qa/src/world/flat-wall.ts`) therefore stands head-on at four to eight places along a place's front wall, on both sides of the door, and is a finding when more than half of the pictures show fewer than two lines (seams, edges, frames) across their middle band. Measured on real pictures: before the seams 0 lines, after 2 to 5. Walls narrower than 2.5 m beside the door of a small place (day-7's Hillside Room) now get seams too: a box face counts from 1.5 m wide and 1.8 m tall. It is wired into `fixture-opens.ts` with the other picture checks. Not yet seen to pass on every fixture: CI's fast job is the first full run.

## Finding: dark windows at night (checked, nothing changed)
- In the day-20 sample at 22:30, Home's and the Workshop's windows are dark by default and glow with `?lit`. The cause is the data, not drawing: both places have `state.lastCareAt: null`, `neglect: 0`, `lamps: true`, and `founded: 2026-11-11`. With no care date the viewer's `neglectFor` counts from `founded`, 48 days before the sample clock, so the place is neglected and its lamps count as off (`placeLight` in `kitGeometry.ts`). So it is a fixture issue (lane S could give the sample places a recent `lastCareAt`), and in the live world it is the spec 4.4 rule working as written. The same dark windows were in the v5-off "before" pictures.
- Wall seams after the second look review: the joint is 0.02 m wide with a hard (one pixel of blur) edge, and within 3 m of the eye the lines come every 0.5 m, so a phone always sees one each way (`wall-after-between-390.png`, standing 0.25 m to the side between two 1 m lines, shows 4 lines). Before 0 lines, after 3. Pictures retaken: 390 head-on day and night, 8 m before and after from the same camera, and `wall-after-night-8m-1280.png`. The Workshop's blue band is a plain box under 1.8 m tall and gets no mullions; no sample has a glass front tall enough, so the paler mullion branch (big glowing faces, transparent boxes from 1 m tall) is not shown in a picture.
- The bench by the door still reads as a plain block in the bottom right of both indoor arrival pictures: try again when the arrival spot is next touched.
- Hillside Room's narrow wall beside the door (day-7): `hillside-wall-before-390.png` (0 lines), `hillside-wall-after-390.png` (4), `hillside-wall-after-8m-1280.png`.
- Wall seams, third review round: the 0.5 m lines now fade out in strength (a separate seam value, faded from 1.5 to 3 m from the eye), they no longer thin out and stop. Faces that glow (windows, lit panes) and transparent boxes get no seams, so the pale mullion branch is removed and left for later, until a sample with a glass front exists (glass stays plain; a pane is flat on purpose). A wall under 2.5 m wide gets joints at 0.6 of the strength (never stronger anywhere). Pictures at the new head: `wall-{before,after}-390.png`, `wall-{before,after}-8m-1280.png`, `wall-{before,after}-45deg-{390,1280}.png` (2.5 m from the wall at 45 degrees), `wall-{before,after}-indoor-390.png` (close to an inside wall), `wall-after-between-390.png`, night `wall-after-night-390.png` and `wall-after-night-8m-1280.png`, and `hillside-wall-{before,after}-390.png`, `hillside-wall-{before,after}-8m-1280.png` (the building is in frame now).

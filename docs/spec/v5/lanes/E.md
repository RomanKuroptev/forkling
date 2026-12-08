# Lane E: world

Lane E builds the world side of v5 in `apps/viewer/**` and `apps/qa/src/world/**`. Everything new stands only when `forkling.dayOne` is set; without it the world starts and looks as today. The pink wall fix is a bug fix and is not gated.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Arrival beside Merge, "Take me to Merge", the grid's `questBoard` flag, `world.board-path` | `claude/v5-E-arrival` | open | waiting for the look reviewer |
| 2. The quest board | | | next |
| 3. The Workshop's screens | | | |
| 4. The pink wall | | | |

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
- The visitor's capsule is 0.45 m (was 0.3), and a screen narrower than 0.6 (width over height) gets a taller field of view that keeps the sideways view of a 0.6 screen (85 degrees on a 390x844 phone, at most 100). Both live in `apps/viewer/src/player/body.ts`. The audit's `CAPSULE` is 0.45 too. The doorway is 2.5 m wide, so the wider capsule has 0.8 m to spare each side (`apps/viewer/test/body.test.ts` walks every starter and sample doorway).
- The audit check `world.flat-wall` (`apps/qa/src/world/flat-wall.ts`, with its test) takes a phone picture at the front wall and counts the largest single colour. It is NOT wired into `fixture-opens.ts` yet: measured on the day-20 Workshop at 390 px, the picture facing the wall is 100% one colour both before (radius 0.3, 70 degrees) and after (0.45, 85 degrees), see `wall-before-390.png` and `wall-after-390.png`. A tall flat wall seen head-on 0.5 m away fills any lens. Asked the coordinator which way to go (camera backs off a wall, or the check is only for angled approaches).

# Lane E: world

Lane E builds the world side of v5 in `apps/viewer/**` and `apps/qa/src/world/**`. Everything new stands only when `forkling.dayOne` is set; without it the world starts and looks as today. The pink wall fix is a bug fix and is not gated.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Arrival beside Merge, "Take me to Merge", the grid's `questBoard` flag, `world.board-path` | `claude/v5-E-arrival` | #514 | waiting for the look reviewer |
| 2. The quest board | `claude/v5-E-board` (stacked on slice 1) | open | waiting for the look reviewer |
| 3. The Workshop's screens | `claude/v5-E-screens` (stacked on slice 2) | open | waiting for the look reviewer |
| 4. The pink wall | | | |

## Chosen by lane E

- `arrivalNear` takes `{merge, places, world, board}`. Outdoors it scans 24 directions at 4, 3.5, 4.5, 3 and 5 m, keeps flat open walkable cells with a clear line to Merge, and prefers the cell whose view past Merge meets the fewest buildings, then the one nearest 4 m.
- Merge inside a place: the visitor stands 8 m out in front of that place's door, facing in. Closer, the front wall fills the view and the world.start-view check (sky and land at least 10%) would fail.
- The first picture waits for Merge's first playback position, then moves; after 2 s without one the old start stays.
- `?stand=` still wins over the arrival.
- The button reads "Take me to <name>" and shows only in a dayOne world.
- `?dayOne` on the fixture world (`?world=local&fixture=6&dayOne`) sets `forkling.dayOne`, to look at all of this in a browser.
- `world.board-path` is pure (no browser): it paths between the front of every place and every other on the grid with the board blocked, and fails if a point of a path lies on the board.

## Needs from other lanes

- Coordinator, for `apps/viewer/CLAUDE.md`: the `?dayOne` fixture flag; the arrival and the button; later, the board.
- The board: a slab 2.4 m wide on two legs, as tall as `frontHeight` of the Workshop's body (never under 4 m), its face painted like a small window titled `rent.exe`. Day, money and up to two trying lines; with no quest data the day and NO SIGNAL.
- Quest numbers: the server's `now.json`, else `quest.json` in the site root, polled every 60 s. For a local or fixture world the viewer's own address stands in for the server.
- Sample worlds in a browser: `VITE_SAMPLE=day-20 pnpm dev`, then `/?world=local&at=<the sample's clock>`. A dev-only Vite plugin (`apply: 'serve'`) serves `test/fixtures/v5/<name>/`; it is not in any build. The audit harness's server also serves a `now.json` that sits beside the world folder.
- Screens: an exhibit of kind `project` with ref `projects/<id>` shows the newest session screenshot (`shots/<n>.png`) that is in the repo; else its title, as before. `loadWorld` reads only the projects that are on a screen (at most 8). The sample worlds have no project on a screen, so the picture was made with a temporary copy of day-20.

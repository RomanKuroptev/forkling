# Lane E: world

Lane E builds the world side of v5 in `apps/viewer/**` and `apps/qa/src/world/**`. Everything new stands only when `forkling.dayOne` is set; without it the world starts and looks as today. The pink wall fix is a bug fix and is not gated.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. Arrival beside Merge, "Take me to Merge", the grid's `questBoard` flag, `world.board-path` | `claude/v5-E-arrival` | #514 | waiting for the look reviewer |
| 2. The quest board | `claude/v5-E-board` (stacked on slice 1) | open | waiting for the look reviewer |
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
- The board: a slab 2.4 m wide on two legs, as tall as `frontHeight` of the Workshop's body (never under 4 m), its face painted like a small window titled `rent.exe`. Day, money and up to two trying lines; with no quest data the day and NO SIGNAL.
- Quest numbers: the server's `now.json`, else `quest.json` in the site root, polled every 60 s. For a local or fixture world the viewer's own address stands in for the server.
- Sample worlds in a browser: `VITE_SAMPLE=day-20 pnpm dev`, then `/?world=local&at=<the sample's clock>`. A dev-only Vite plugin (`apply: 'serve'`) serves `test/fixtures/v5/<name>/`; it is not in any build. The audit harness's server also serves a `now.json` that sits beside the world folder.
- The "Take me to ..." button measures 44 by 230 px at 390 and at 1280 (measured with getBoundingClientRect on the fixture world); it was only the picture scale that made it look smaller.

## Needs from other lanes

- Coordinator, for `apps/viewer/CLAUDE.md`: the `?dayOne` fixture flag; the arrival and the button; later, the board.

## Findings (not fixed here)

- At night in the day-20 sample, Home's door and windows are dark although look.md says a lit door, window and screens at night. The "before" picture at the old start (v5 off) shows the same, so it is not caused by this lane. Not checked: whether the sample places count as neglected (no recent care), which would explain it; `?lit` shows the cared-for look. If it is a real bug it can be its own small PR.
- Board look after the review of #524: three title-bar buttons, a larger title, trying lines in ink, a contact shadow, a thicker frame; at night the face and frame glow harder (emissive 0.8 to 1.7, frame 0.15 to 1.1) so the bloom (threshold 0.9) gives a soft halo while the ink text stays sharp.
- Not done from the sketch: a progress bar and a squarer billboard (the foot is 2.4 m wide, fixed by lane S's `questBoardSpot`, and the board must be as tall as the Workshop front).
- Polish after the look review of #514 and #524: indoor arrival tilts down 10 degrees; outdoor arrival has the horizon nearer the middle and prefers a cell with the board in view; the board face is drawn unlit so its ink stays ink at night (only face and frame glow), in Press Start 2P (headline) and VT323 (text). Place signs were not changed (they are CSS/canvas elsewhere); they can take the same fonts in a later slice. Pictures: `polish-*.png`.
- Ideas, not to do: a progress bar and a squarer board; the Workshop's outside band showing the project; Home having no screen.
- Polish round 2 (look review of #539): outdoor arrival ranks Merge's face readable first (angle off its heading weighs 10, a view blocked by a building 2 per cell, the board in view only 0.4), so on a phone the face is seen from the front. The board's type is bigger (text 68 px, title bar 34 px) and a soft additive glow behind it shows at night. Indoor pictures: `arrival-indoor-after-1280.png`, `arrival-indoor-after-390.png`.
- Round 3 of #539: the indoor first view stands 0.45 m right of the door's middle (the bench beside the door is less cut by the picture's edge). The tilt is not skipped at night; `arrival-indoor-after-night-1280.png` is retaken with it. The night glow is rounder and stronger (a plane 7 m wider than the board). In the pictures the centre cursor (`.cursor`) and the merge.exe pop-up are hidden only for the screenshots (a style added by the screenshot script); the viewer is unchanged.
- Idea for later: on a phone the board is a tall column of small text; the sketch's layout (big DAY, big money line, a progress bar, one "trying" strip) reads faster. Also a taller name strip on the Workshop screen, one "off" colour for empty screens and side bars, and the dark edge on the screen frame's left side.

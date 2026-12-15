import { MENU5_KEYS } from './menu5.ts'

/**
 * `v5.css`: what the v5 pages add to the site's one stylesheet (the front page with the rent, and the proposal pages). It is a file of
 * its own, linked only from a v5 page of a world with `v5.on`, so `style.css` and every page of a v4 world stay byte for byte as they were.
 * The look is the Merge 95 look of the mockups Roman approved on 14 December 2026 (docs/spec/v5/look/mockups/), with his changes:
 * the rent window and the logbook are the two big windows, and a stamp never sits on the words beside it.
 */
export const STYLE_V5 = `/* The v5 front page: two big windows (the rent, the logbook), the rest smaller. */
.q-headline { font-size: 14px; line-height: 1.7; text-shadow: 3px 3px 0 var(--deep), 0 0 18px var(--hot); }
.q-desk { gap: 18px; }
.q-desk .col-a, .q-desk .col-b { gap: 18px; align-content: start; }
.w95 > .title { background: linear-gradient(90deg, var(--purple), var(--hot) 60%, var(--cyan)); }
/* rent.exe */
.q-rentgrid { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 14px; align-items: center; }
.q-day { background: #12042e; color: var(--green); font: 13px/1.5 var(--pixel); padding: 10px 12px; text-align: center; }
.q-day b { display: block; font-size: 30px; font-weight: 400; color: var(--white); text-shadow: 2px 2px 0 var(--hot); }
.q-amount { margin: 0; }
.q-amount strong { font: 22px/1.3 var(--pixel); font-weight: 400; margin-right: 6px; }
.q-amount span { color: var(--quiet); }
.q-meter { position: relative; height: 26px; margin-top: 8px; background: var(--white); border: 2px solid var(--ink); }
.q-fill { position: absolute; inset: 0 auto 0 0; background: repeating-linear-gradient(90deg, var(--hot) 0 10px, var(--purple) 10px 14px); }
.q-extra { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(90deg, var(--green) 0 10px, #12c765 10px 14px); }
.q-mark { position: absolute; top: -5px; bottom: -5px; width: 4px; margin-left: -2px; background: var(--ink); }
.q-rest { margin: 12px 0 8px; font-size: 28px; line-height: 1.15; }
.q-try { margin: 8px 0; padding: 6px 10px; background: var(--white); border: 2px solid var(--ink); }
.q-try strong { color: var(--purple); font-weight: 400; }
.q-tip { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0 0; }
.q-tip .btn { flex: 0 1 auto; }
/* The forkling's own window: smaller than the two big ones. */
.q-live .still { aspect-ratio: 1200 / 520; }
.q-live .right-now strong { font-weight: 400; }
/* logbook.txt */
.q-log { background: var(--white); border: 2px solid var(--ink); padding: 10px 14px; font-size: 28px; line-height: 1.18; }
.q-log p { margin: 0 0 0.5rem; }
.q-log p:first-of-type { display: inline; }
.q-logday { font: 12px/1.6 var(--pixel); font-weight: 400; color: var(--purple); margin-right: 4px; }
.q-empty { color: var(--quiet); }
.q-logbook .pager { margin: 8px 0 0; }
/* who is Merge? */
.q-who .w95-body, .q-strip .w95-body, #notebox .w95-body { font-size: 24px; line-height: 1.15; }
.q-own h1, .q-own h2, .q-own h3 { font-size: 11px; margin: 0.6rem 0 0.2rem; }
.q-own { background: var(--white); border: 2px solid var(--ink); padding: 6px 12px; }
/* Proposals: a stamp and a title. The row wraps: a long stamp takes its own line and never sits on the title. */
.q-props { list-style: none; margin: 0; padding: 0; background: var(--white); border: 2px solid var(--ink); }
.q-props li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 7px 10px; border-bottom: 2px dotted #c9a5d8; }
.q-props li:last-child { border-bottom: 0; }
.q-ptitle { flex: 1 1 8em; min-width: 0; overflow-wrap: anywhere; }
.q-props small { flex: 1 1 100%; font-size: 20px; }
.q-struck a, .q-struck { text-decoration: line-through; text-decoration-color: #9a8ab8; }
.stamp { flex: 0 1 auto; max-width: 100%; display: inline-block; font: 11px/1.3 var(--pixel); padding: 4px 6px; border: 2px solid var(--ink); white-space: normal; overflow-wrap: anywhere; }
.s-draft { background: var(--white); border-style: dashed; }
.s-back { background: var(--hot); color: var(--white); }
.s-failed { background: #d9145c; color: var(--white); border-style: dashed; }
.s-checked { background: #c7f3ff; }
.s-wait { background: var(--sun); }
.s-later { background: #e6d8ff; }
.s-trial { background: var(--cyan); }
.s-no { background: #d9d3e8; color: var(--quiet); text-decoration: line-through; }
.s-kept { background: var(--green); }
.s-dropped { background: #d9d3e8; color: var(--quiet); border-style: dashed; }
.s-ended { background: var(--peach); }
/* A proposal's page. */
.q-stack { display: grid; gap: 18px; max-width: 900px; }
.q-stack .foot { margin: 0; text-align: left; }
.q-phead { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 0 0 8px; }
.q-phead span:last-child { flex: 1 1 12em; min-width: 0; }
.q-kv { display: flex; justify-content: space-between; gap: 10px; border-bottom: 2px dotted #c9a5d8; padding: 2px 0; }
.q-kv span:last-child { color: var(--purple); text-align: right; }
.q-stack h3 { color: var(--purple); margin: 0.9rem 0 0.1rem; }
.q-facts, .q-hist { list-style: none; margin: 8px 0; padding: 0; background: var(--white); border: 2px solid var(--ink); }
.q-fact, .q-hist li { padding: 8px 10px; border-bottom: 2px dotted #c9a5d8; }
.q-fact:last-child, .q-hist li:last-child { border-bottom: 0; }
.q-fact p { margin: 4px 0; }
.mark { display: inline-block; max-width: 100%; font: 11px/1.3 var(--pixel); padding: 4px 6px; border: 2px solid var(--ink); overflow-wrap: anywhere; }
.mark.ok { background: var(--green); }
.mark.bad { background: var(--hot); color: var(--white); }
.mark.out { background: var(--sun); }
.mark.none { background: #d9d3e8; color: var(--quiet); border-style: dashed; }
.q-quote { color: var(--ink); }
/* One rule for a source: its link is joined to the end of its quote, so it starts on the line the quote ends on, and it breaks between its parts (the page writes the places). */
.q-quote a { overflow-wrap: normal; }
.q-sr, .q-data { margin: 4px 0; padding: 4px 10px; background: #f3ecff; border: 0; border-left: 6px solid var(--purple); font-size: 24px; line-height: 1.15; }
.q-data { background: #fff7e6; border-left-color: var(--peach); }
.q-srwho { color: var(--purple); }
/* The quest pages: trials, the map of ways, hints, the ledger. */
.q-trial { display: grid; gap: 4px; padding: 4px 0 10px; }
.q-trial + .q-trial { border-top: 2px solid var(--ink); padding-top: 10px; }
/* A trial's stamp stands above its title, as a stamp does in every list on a phone. */
.q-trial .stamp { justify-self: start; order: -1; }
.q-trial p { margin: 0; }
.q-trial .actions { margin-top: 6px; }
.q-ttl { font-size: 28px; line-height: 1.1; }
.q-kv a { color: var(--purple); }
.q-wh { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 4px 10px; }
.q-wh p { flex: 1 1 12em; min-width: 0; margin: 0; }
.q-wh .stamp { flex: none; }
.chip { flex: none; display: inline-block; padding: 0 8px; border: 2px solid var(--ink); background: var(--white); }
.q-ai .mark { margin-right: 4px; }
.q-who { margin: 6px 0 0; font-size: 22px; }
.q-answer { color: var(--purple); }
.q-amt { flex: none; min-width: 4.5em; font: 13px/1.4 var(--pixel); color: #0a8a43; }
.q-ledger .q-amount { margin-bottom: 4px; }
.q-ledger .q-props { margin: 8px 0; }
.q-notyet p { margin: 0 0 4px; }
.q-strip .q-props { margin: 6px 0; }
/* The phone repairs (decided 10.12): a caption on a tile ends at a sentence, or opens on a tap; a toy's frame is scaled to the screen. */
.q-cap { display: block; margin: 6px 8px 8px; color: var(--quiet); font-size: 20px; line-height: 1.1; overflow-wrap: anywhere; }
details.q-cap summary { cursor: pointer; min-height: 44px; }
.shelf.gtiles { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
.gt.q-ptile, .work.gt { display: flex; flex-direction: column; background: var(--white); }
.gt.q-ptile a, .work.gt a { height: auto; }
.work-frame.scaled { max-width: 640px; overflow: hidden; }
.work-frame.scaled iframe { width: 640px; max-width: none; height: 480px; transform-origin: 0 0; }
/* A project's timelapse: a step's number stands on its caption's line, not at the foot of its picture. */
.timelapse { list-style: none; padding: 0; counter-reset: lapse; }
.timelapse .session { counter-increment: lapse; margin: 0 0 14px; }
.timelapse .session > p:last-child::before { content: counter(lapse) ". "; }
.timelapse time::after { content: ":"; }
.q-lives { list-style: none; padding: 0; }
.q-lives li { padding: 8px 0; border-bottom: 2px dotted #c9a5d8; }
/* The small rows on the front page, and a field note's sources. */
.q-rows .chip { font: 11px/1.3 var(--pixel); padding: 4px 6px; }
.q-rows .btn { flex: 0 1 auto; }
.q-says { color: var(--purple); }
.q-note .q-log { margin: 8px 0; }
/* A file name in a sentence is in the page's own font and size, not the browser's monospace. */
code { font: inherit; overflow-wrap: anywhere; }
.q-more { margin-top: 10px; color: var(--white); text-shadow: 2px 2px 0 var(--deep); }
.q-more a { margin: 0 6px; white-space: nowrap; }
/* The v5 menu (decided 10.7): eight icons in one column on a laptop, and the start menu of the mockup on any screen. */
.m5-ic { display: block; flex: none; width: 40px; height: 40px; background: center / contain no-repeat; image-rendering: pixelated; }
${MENU5_KEYS.map((k) => `.m5-${k} { background-image: url('icons5/${k}.svg'); }`).join('\n')}
.icons.m5 .icon { padding: 6px 2px; font-size: 22px; }
.icons.m5 .m5-ic { filter: drop-shadow(2px 2px 0 var(--ink)); }
.icons.m5 .icon[aria-current] { background: rgb(140 30 255 / 55%); outline: 2px dotted var(--white); outline-offset: 0; }
.menu.m5 { padding: 0; min-width: 0; width: min(260px, calc(100vw - 16px)); border: 2px solid; border-color: var(--white) #5a1a7a #5a1a7a var(--white); box-shadow: 4px 4px 0 rgb(26 11 59 / 55%); }
.m5-bar { display: block; padding: 8px; color: var(--white); font: 10px/1.4 var(--pixel); font-weight: 400; background: linear-gradient(0deg, var(--purple), var(--hot)); }
.menu.m5 a { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 4px 12px; font-size: 25px; line-height: 1.1; border-top: 2px dotted #c9a5d8; }
.menu.m5 a:first-of-type { border-top: 0; }
.menu.m5 .m5-ic { width: 28px; height: 28px; }
.taskbar.m5 { gap: 6px; padding: 0 4px; }
/* The start button keeps its width and its one line: the page's name beside it is what gives way. */
.taskbar.m5 .start { flex: none; }
.taskbar.m5 .start-btn { white-space: nowrap; color: var(--white); text-shadow: 1px 1px 0 #3a0a5e; background: linear-gradient(90deg, #ff6ad5, var(--cyan)); }
.m5-page, .taskbar.m5 .tray { font-size: 19px; line-height: 1.2; padding: 3px 10px; color: var(--ink); white-space: nowrap; border: 2px solid; border-color: #5a1a7a var(--white) var(--white) #5a1a7a; }
.m5-page { min-width: 0; overflow: hidden; text-overflow: ellipsis; background: #ffe9f8; }
.taskbar.m5 .tray { flex: none; }
/* On a phone a stamp always has its own line above the title: never beside it in one row and above it in the next. */
@media (max-width: 599px) {
  .q-props li:has(> .stamp), .q-props li:has(> .chip), .q-phead { flex-direction: column; align-items: flex-start; }
  .q-props li:has(> .stamp) > *, .q-props li:has(> .chip) > *, .q-phead > *, .q-phead > span:last-child { flex: 0 0 auto; max-width: 100%; }
  .q-wh { flex-direction: column-reverse; align-items: flex-start; }
  /* Room in the taskbar for a section's whole name ("Field notes") beside the clock. */
  .m5-page, .taskbar.m5 .tray { padding: 3px 5px; }
  .q-wh p { flex: 0 0 auto; }
}
/* The front page in one column: the windows in reading order, with the notes last. In two columns the notes are under the forkling's own window. */
@media (max-width: 1099px) {
  .q-desk .col-a, .q-desk .col-b { display: contents; }
  .q-desk #notebox { order: 1; }
}
@media (min-width: 900px) {
  .icons.m5, .shell:has(> .bare) .icons.m5 { display: flex; flex-direction: column; gap: 8px; width: 96px; }
}
@media (min-width: 900px) {
  .q-headline { font-size: 19px; }
  .q-amount strong { font-size: 28px; }
  .q-day b { font-size: 38px; }
}
@media (min-width: 1100px) {
  .q-desk { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .q-log { font-size: 30px; }
}
`

import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { POINTS_HELD_MAX } from '@forkling/schema'
import { FRESH_ARCHIVE, freshPlanLines, migrateFresh } from './migrate-fresh.ts'

const USAGE = `usage: pnpm --filter @forkling/mind migrate-fresh --world <dir> [--archive v2] [--template <dir>] [--start-points <n>] [--day-one <YYYY-MM-DD>]
         [--v5 [--ref <tag>] [--owner-name <name>] [--tip-url <https url>]] [--apply]

  --world     the world repo to give a fresh start
  --template  the forkling-world template to take the fresh files from (default: this engine's)
  --start-points  points in hand in the fresh mind/state.json (0 to ${POINTS_HELD_MAX}), topped up for today, so the first
              waking tick today grants nothing more and tomorrow adds the daily amount (a build session needs 300 in hand)
  --archive   the archive's name (default v1): the life moves to archive/<name>/; v2 or later also sets forkling.json's dayOne to today
  --day-one   the day the new life starts (today or up to 7 days ahead): day 1 in forkling.json and the day the start points are for.
              Without it both are the date at run time. With it, run the command while the world sleeps and keep it asleep until that day
  --v5        the start of a v5 life (docs/ops/v5-fresh-start.md): also sets v5.on in mind/config.json (the rest of it kept), adds the
              approved rent sentence to self/seed.md (nothing else in it changes; before and after are printed), writes an empty
              brain/credits.json and the template's .gitignore where the world has none, replaces the workflows with the template's,
              and sets ownerName in forkling.json where there is none, and writes mind/powers.json and mind/hints.json as empty lists
  --ref       with --v5: the engine tag the workflows are pinned to (FORKLING_REF), like v0.20.0 (default: the template's own)
  --owner-name  with --v5: the owner's first name for forkling.json (default: Roman, written only where there is none)
  --tip-url   with --v5: the tip link for forkling.json; without it none is written and the site shows no tip button
  --apply     do it; without it the plan is only printed

Merge's memory, goals, wants, points, diary, notebook, souvenirs, trails, works, places, page, projects and requests
(and, under v5, its proposals, acts, outbox, map, field notes, powers, hints and searches)
move to ${FRESH_ARCHIVE}/ (or archive/<name>/) with the same paths, and the mind starts again from the template. forkling.json, the seed, the budget
and credits, mind/config, sources, health, ticks and tools, the notes, memory/visitors.json, the workflows and the pet-era
archive/ stay. Nothing is deleted. Run it on a clone, read the plan, then commit and push the result yourself.`

const { values } = parseArgs({
  options: {
    world: { type: 'string' },
    template: { type: 'string' },
    'start-points': { type: 'string' },
    archive: { type: 'string' },
    'day-one': { type: 'string' },
    v5: { type: 'boolean', default: false },
    ref: { type: 'string' },
    'owner-name': { type: 'string' },
    'tip-url': { type: 'string' },
    apply: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})
if (values.help || !values.world) {
  console.log(USAGE)
  process.exit(values.help ? 0 : 1)
}

// `pnpm --filter` runs from apps/mind; relative paths mean relative to where the user typed the command.
const here = process.env.INIT_CWD ?? process.cwd()
const world = resolve(here, values.world)
const template = values.template ? resolve(here, values.template) : join(fileURLToPath(new URL('../../../templates/forkling-world', import.meta.url)))
const raw = values['start-points']
const startPoints = raw === undefined ? undefined : /^\d+$/.test(raw) ? Number(raw) : Number.NaN
const forV5 = { ...(values.ref ? { ref: values.ref } : {}), ...(values['owner-name'] ? { ownerName: values['owner-name'] } : {}), ...(values['tip-url'] ? { tipUrl: values['tip-url'] } : {}) }
if (!values.v5 && Object.keys(forV5).length > 0) {
  console.error('--ref, --owner-name and --tip-url go with --v5')
  process.exit(1)
}
const plan = migrateFresh(world, template, {
  apply: values.apply,
  startPoints,
  ...(values.archive ? { archive: values.archive } : {}),
  ...(values['day-one'] ? { dayOne: values['day-one'] } : {}),
  ...(values.v5 ? { v5: forV5 } : {}),
})
for (const line of freshPlanLines(plan)) console.log(line)

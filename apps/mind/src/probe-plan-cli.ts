import { execSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PRICES, type Prices } from '@forkling/sim'
import { costUsd, type ModelId, type Usage } from './budget.ts'
import { hasCredentials } from './credentials.ts'
import { anthropicClient } from './llm.ts'
import { ALL_VARIANTS, count, MOMENTS, prepareWorld, runSample, snapshotWorld, VARIANTS, type Counts, type Sample } from './probe-plan.ts'
import { loadSpecies } from './species.ts'

const USAGE = `usage: pnpm --filter @forkling/mind probe-plan --repo <clone of a world repo> --out <dir> [--variants A,R,B,C,D,E] [--moments morning,buildResult,replan]
       [--morning-samples 10] [--decide-samples 20] [--concurrency 4] [--cap 4]
  Real planning calls only (morning on Sonnet, decide on Haiku), against the world as it was just before each moment. --cap stops the run in dollars.`

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      out: { type: 'string' },
      variants: { type: 'string', default: VARIANTS.map((v) => v.id).join(',') },
      moments: { type: 'string', default: MOMENTS.map((m) => m.id).join(',') },
      'morning-samples': { type: 'string', default: '10' },
      'decide-samples': { type: 'string', default: '20' },
      concurrency: { type: 'string', default: '4' },
      cap: { type: 'string', default: '4' },
      help: { type: 'boolean', default: false },
    },
  })
  if (values.help || !values.repo || !values.out) {
    console.log(USAGE)
    return
  }
  if (!hasCredentials(process.env)) throw new Error('no model key: the plan probe makes real calls')
  const cwd = process.env.INIT_CWD ?? process.cwd()
  const repo = resolve(cwd, values.repo)
  const out = resolve(cwd, values.out)
  const variants = values.variants.split(',').map((id) => ALL_VARIANTS.find((v) => v.id === id.trim()) ?? (() => { throw new Error(`unknown variant ${id}`) })())
  const moments = values.moments.split(',').map((id) => MOMENTS.find((m) => m.id === id.trim()) ?? (() => { throw new Error(`unknown moment ${id}`) })())
  const cap = Number(values.cap)
  const concurrency = Math.max(1, Number(values.concurrency))
  mkdirSync(out, { recursive: true })
  const samplesFile = join(out, 'samples.jsonl')
  writeFileSync(samplesFile, '')

  const forkling = JSON.parse(readFileSync(join(repo, 'forkling.json'), 'utf8')) as { species?: string }
  const species = loadSpecies(forkling.species ?? 'cat')
  const llm = anthropicClient()
  const price = (model: string, usage: unknown) => costUsd(model as ModelId, usage as Usage)

  const snaps = new Map<string, string>()
  for (const m of moments) {
    const dir = join(out, 'snapshots', m.id)
    rmSync(dir, { recursive: true, force: true })
    execSync(`git -C "${repo}" worktree prune`)
    snapshotWorld(repo, m, dir)
    snaps.set(m.id, dir)
  }

  const jobs = moments.flatMap((m) => variants.flatMap((v) => Array.from({ length: Number(m.id === 'morning' ? values['morning-samples'] : values['decide-samples']) }, (_, i) => ({ m, v, i }))))
  // Interleaved, so a run stopped by its cap still has every variant at every moment.
  jobs.sort((a, b) => a.i - b.i)
  const samples: Sample[] = []
  let spent = 0
  let next = 0
  let stopped = false
  const worker = async () => {
    while (next < jobs.length && !stopped) {
      const { m, v, i } = jobs[next++]!
      const dir = join(out, 'runs', `${m.id}-${v.id}-${i}`)
      rmSync(dir, { recursive: true, force: true })
      prepareWorld(snaps.get(m.id)!, v, dir)
      try {
        const s = await runSample({ dir, moment: m, variant: v, llm, price, deps: { pack: species.pack, behaviors: species.behaviors, speciesPersona: species.persona, engine: 'probe' } })
        if (i === 0) {
          mkdirSync(join(out, 'prompts'), { recursive: true })
          s.answers.forEach((a, n) => a.prompt && writeFileSync(join(out, 'prompts', `${m.id}-${v.id}-${n + 1}.txt`), `--- system ---\n${a.prompt.system}\n\n--- user ---\n${a.prompt.user}\n`))
        }
        for (const a of s.answers) delete a.prompt
        samples.push(s)
        spent += s.usd
        appendFileSync(samplesFile, JSON.stringify(s) + '\n')
        console.log(`${m.id} ${v.id} #${i}: ${s.kept ? s.kept.map((x) => `${x.verb}${x.size === 'sketch' ? '(sketch)' : ''}`).join(' ') : 'no plan kept'}${s.turnedDown.length ? ` [turned down: ${s.turnedDown.join(' | ').slice(0, 120)}]` : ''}  $${spent.toFixed(3)}`)
      } catch (e) {
        console.log(`${m.id} ${v.id} #${i}: failed: ${e instanceof Error ? e.message : String(e)}`)
      }
      // The first sample of each pair is kept to look at; the rest are removed.
      if (i > 0) rmSync(dir, { recursive: true, force: true })
      if (spent >= cap) stopped = true
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))

  const table: Record<string, Record<string, Counts>> = {}
  for (const m of moments) {
    table[m.id] = {}
    for (const v of variants) {
      const prices: Prices = { ...PRICES, ...(v.prices ?? {}) }
      table[m.id]![v.id] = count(samples.filter((s) => s.moment === m.id && s.variant === v.id), prices)
    }
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify({ spent, stopped, variants, moments, table }, null, 2))
  writeFileSync(join(out, 'results.md'), report(table, variants, moments, spent, stopped))
  console.log(`spent $${spent.toFixed(3)}${stopped ? ' (stopped at the cap)' : ''}; ${join(out, 'results.md')}`)
}

const per = (n: number, of: number) => (of > 0 ? (n / of).toFixed(2) : '–')
const pct = (n: number, of: number) => (of > 0 ? `${Math.round((100 * n) / of)}%` : '–')

function report(table: Record<string, Record<string, Counts>>, variants: readonly (typeof VARIANTS)[number][], moments: typeof MOMENTS, spent: number, stopped: boolean): string {
  const lines = ['# Plan probe results', '', `Spent $${spent.toFixed(3)}${stopped ? ', stopped at the cap' : ''}.`, '', ...variants.map((v) => `- **${v.id}**: ${v.label}`), '']
  for (const m of moments) {
    lines.push(`## ${m.label} (${m.at})`, '', '| Variant | Plans kept | Turned down first try | Plans with a build | Plans with a proposal | Plans with a sketch | Sketches per plan | Builds per plan | Map redraws per plan | Searches per plan | Points planned | Kept the proposal to come |', '|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const v of variants) {
      const c = table[m.id]![v.id]!
      lines.push(`| ${v.id} | ${c.kept}/${c.samples} | ${pct(c.firstTryTurnedDown, c.samples)} | ${pct(c.withBuild, c.kept)} | ${pct(c.withProposal, c.kept)} | ${pct(c.withSketch, c.kept)} | ${per(c.sketches, c.kept)} | ${per(c.builds, c.kept)} | ${per(c.maps, c.kept)} | ${per(c.searches, c.kept)} | ${per(c.pointsPlanned, c.kept)} | ${m.patch ? pct(c.keptPending, c.kept) : '–'} |`)
    }
    lines.push('')
    for (const v of variants) {
      const reasons = Object.entries(table[m.id]![v.id]!.reasons).sort((a, b) => b[1] - a[1]).slice(0, 4)
      if (reasons.length) lines.push(`- ${v.id} turned down for: ${reasons.map(([r, n]) => `${r} (${n})`).join('; ')}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.stack : e)
  process.exit(1)
})

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { TOTAL_CAP_USD } from '@forkling/schema'
import { localDate } from '@forkling/sim'
import Anthropic from '@anthropic-ai/sdk'
import { createBrowserChecker } from './builds/browser-check.ts'
import { createSandbox } from './builds/sandbox-run.ts'
import { anthropicSessionModel } from './builds/session.ts'
import { hasCredentials } from './credentials.ts'
import { fakeFetch, fakeModel, fakeResolver, fakeSandbox, fakeSessionModel, loadRecordedWeb, recordedFetch, recordedPageReader, recordedSearch } from './fast-forward-fakes.ts'
import { ACT_CRASHES, type ActCrash } from './fast-forward-acts.ts'
import { v5On } from './fast-forward-rules.ts'
import { dnsResolver, systemResolver } from './web/address.ts'
import { localMidnight, remotesOf, runFastForward } from './fast-forward.ts'
import { parseHints, parseMoney, ROMAN_MODES, type RomanMode } from './fast-forward-issues.ts'
import { anthropicClient } from './llm.ts'
import { loadSpecies } from './species.ts'
import { snapshotFetch } from './web/snapshot.ts'

const USAGE = `usage: pnpm --filter @forkling/mind fast-forward (--world <copy> | --clone-from <url> [--world <new dir>]) [--days 7] [--cap 3] [--start <YYYY-MM-DD>] [--out <dir>] [--sessions] [--capture-prompts] [--web-snapshot <dir>] [--roman yes|no|mixed|silent] [--money "<day>:<usd> ..."] [--hints <file>] [--act-crash before-send|after-send] [--public-addresses <a,b>] [--without-search] [--dry-run]

The fast-forward test: createLoop and the build worker on a fake clock over a throwaway copy of a world, real Haiku and
Sonnet calls through the budget guard with a hard cap for the run, the real web allowlist and fetcher (read-only). At the
end it writes the run report and a short summary (path printed). Exit code 0 on a pass.

  --world       a copy with no git remote (it refuses one that has a remote; nothing can be pushed)
  --clone-from  clone this into a new directory first and remove its origin (into --world if given, else a temp dir)
  --days        simulated days (default 7): at most 31, or 62 in a dry run (a v5 trial's end is judged from 35)
  --cap         the most the run may spend, in US dollars (default 3)
  --start       the local date the run starts at midnight (default tomorrow in the world's time zone)
  --out         where the summary goes (default a new temp dir)
  --sessions    give the loop build sessions (step 4): the build verb is on, and sessions run in this process with a local browser, not the
                sandbox unit. They count against --cap, and a session over $1 fails the run (Roman's rule of 18 November). Default off
  --web-snapshot  read the web from a recorded copy (the audit harness's qa/web-snapshot) instead of the real web or the dry run's
                empty one; an address not in it is missing. Real or dry run
  --capture-prompts  keep every model call's prompt in <out>/prompts.jsonl (for the audit harness; never inside the world). Default off
  --roman       a world with v5 on: how the simulated Roman labels proposals and acts on the fake issue client, as the owner, at
                the next 09:00 (yes, no, mixed drawn from the world's seed, or silent). Default yes. A stranger comments and labels too
  --money       a world with v5 on: Roman's ledger comments, "<day>:<usd>" separated by spaces, booked as earned at 09:00 that day
  --hints       a world with v5 on: a JSON file of Roman's hints, [{"day": 2, "text": "..."}], posted at 09:00 on their day
  --web-recorded  a world with v5 on: read pages, searches and names from a recorded web file (default for a v5 dry run:
                apps/mind/test/fixtures/ff-v5/web.json); any host, nothing real is reached
  --public-addresses  a world with v5 on, on the real web (no --dry-run, --web-recorded or --web-snapshot): this machine's own public
                IPv4 and IPv6 addresses, comma-separated, refused like private ones (or FORKLING_PUBLIC_ADDRESSES, as on the server).
                With neither, private ranges and this machine's interface addresses are refused and the summary says so. Such a
                run has the server's web: the open web behind the address check, the model's web search (counted under --cap)
                and the fact check's page reader. A bad entry stops the run before any model call
  --dns         such a run: DNS servers to ask in place of this machine's own, comma-separated (for a machine whose own resolver
                does not answer plain queries). The run looks up one name before the first model call and stops if it fails
  --without-search  let such a run go on when no search source could be built (default: it stops before the first model call)
  --act-crash   a v5 dry run (it has the fake adapter and the act queue, so an act can be drafted, checked, answered by the simulated
                Roman and "sent" to nowhere): plan one crash on the first act that gets there, before the adapter is called
                (before-send) or after it sent and before the result is recorded (after-send). The act must never be sent again
  --dry-run     a smoke run with a fake model and a fake web: no key needed, nothing spent

The model key comes from ANTHROPIC_API_KEY; without it only --dry-run runs.`

/** The longest dry run: two trial cycles of a v5 world. */
const MAX_DRY_RUN_DAYS = 62

const engineRoot = fileURLToPath(new URL('../../..', import.meta.url))

/** The engine commit this runs on, marked dirty when the working tree has changes. */
function engineCommit(): string {
  try {
    const sha = execFileSync('git', ['-C', engineRoot, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim()
    const dirty = execFileSync('git', ['-C', engineRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim() !== ''
    return `${sha}${dirty ? '-dirty' : ''}`
  } catch {
    return 'unknown'
  }
}

/** The host the model client calls: Anthropic's API, or the one `ANTHROPIC_BASE_URL` names. */
function modelHost(): string {
  try {
    return new URL(process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').hostname
  } catch {
    return 'api.anthropic.com'
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      world: { type: 'string' },
      'clone-from': { type: 'string' },
      days: { type: 'string', default: '7' },
      cap: { type: 'string', default: '3' },
      start: { type: 'string' },
      out: { type: 'string' },
      sessions: { type: 'boolean', default: false },
      'capture-prompts': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'web-snapshot': { type: 'string' },
      roman: { type: 'string', default: 'yes' },
      money: { type: 'string' },
      hints: { type: 'string' },
      'web-recorded': { type: 'string' },
      'act-crash': { type: 'string' },
      'public-addresses': { type: 'string' },
      'without-search': { type: 'boolean', default: false },
      dns: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log(USAGE)
    return 0
  }
  const days = Number(values.days)
  const cap = Number(values.cap)
  const dryRun = values['dry-run']
  // A real run is at most a month; a dry run costs nothing, and the trial-end row of a v5 world is judged only from 35 days.
  const maxDays = dryRun ? MAX_DRY_RUN_DAYS : 31
  if (!Number.isInteger(days) || days < 1 || days > maxDays) throw new Error(`--days is a whole number from 1 to ${maxDays}${dryRun ? ' in a dry run' : ''}\n\n${USAGE}`)
  if (!Number.isFinite(cap) || cap <= 0 || cap > TOTAL_CAP_USD) throw new Error(`--cap is dollars, more than 0 and at most ${TOTAL_CAP_USD}\n\n${USAGE}`)
  const mode = values.roman as RomanMode
  if (!ROMAN_MODES.includes(mode)) throw new Error(`--roman is one of ${ROMAN_MODES.join(', ')}\n\n${USAGE}`)
  const actCrash = values['act-crash'] as ActCrash | undefined
  if (actCrash !== undefined && !ACT_CRASHES.includes(actCrash)) throw new Error(`--act-crash is one of ${ACT_CRASHES.join(', ')}\n\n${USAGE}`)
  if (actCrash !== undefined && !dryRun) throw new Error('--act-crash goes with --dry-run: only a dry run has the fake adapter')
  const money = values.money ? parseMoney(values.money) : undefined
  const hints = values.hints ? parseHints(JSON.parse(readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), values.hints), 'utf8'))) : undefined
  const dnsServers = values.dns ? values.dns.split(',').map((x) => x.trim()).filter(Boolean) : null
  const snapshot = values['web-snapshot'] ? resolve(process.env.INIT_CWD ?? process.cwd(), values['web-snapshot']) : null
  if (!dryRun && !hasCredentials(process.env)) throw new Error('no ANTHROPIC_API_KEY: set it for a real run, or pass --dry-run for a smoke run with the fakes')

  const base = process.env.INIT_CWD ?? process.cwd()
  let dir: string
  if (values['clone-from']) {
    dir = values.world ? resolve(base, values.world) : join(mkdtempSync(join(tmpdir(), 'forkling-ff-world-')), 'world')
    if (existsSync(dir) && values.world) throw new Error(`${dir} already exists: --clone-from makes a fresh copy`)
    console.log(`cloning into ${dir}`)
    execFileSync('git', ['clone', '--quiet', values['clone-from'], dir], { stdio: 'inherit' })
    execFileSync('git', ['-C', dir, 'remote', 'remove', 'origin'])
  } else {
    if (!values.world) throw new Error(`--world or --clone-from is required\n\n${USAGE}`)
    dir = resolve(base, values.world)
    if (!existsSync(join(dir, 'forkling.json'))) throw new Error(`${dir} is not a world (no forkling.json)`)
  }
  const remotes = remotesOf(dir)
  if (remotes.length) throw new Error(`${dir} has a git remote (${remotes.join(', ')}). Fast-forward runs only on a copy with none: remove it yourself, or use --clone-from`)

  const forkling = JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')) as { species?: string; timezone?: string }
  // A v5 world reads a recorded web in a dry run, or when one is named (decided 14): pages and searches for any host, and a fake resolver.
  const v5 = v5On(dir)
  const recordedFile = values['web-recorded'] ? resolve(base, values['web-recorded']) : v5 && dryRun ? fileURLToPath(new URL('../test/fixtures/ff-v5/web.json', import.meta.url)) : null
  const recorded = recordedFile ? loadRecordedWeb(recordedFile) : null
  const timezone = forkling.timezone ?? 'Europe/Stockholm'
  const species = loadSpecies(forkling.species ?? 'cat')
  const startDate = values.start ?? localDate(timezone, Date.now() + 86_400_000)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('--start is a date, like 2026-11-20')
  const outDir = values.out ? resolve(base, values.out) : mkdtempSync(join(tmpdir(), 'forkling-fast-forward-'))
  const engine = engineCommit()

  console.log(`${dryRun ? 'dry run (fake model, fake web)' : 'real run'}${values.sessions ? ' with build sessions' : ''}: ${days} days from ${startDate}, cap $${cap}, engine ${engine}`)
  // A real run of a v5 world reads the open web through the engine's own resolver. Prove it answers before anything is spent:
  // on 15 December 2026 a whole real run read no page because this machine's only DNS server was a local stub.
  if (v5 && !snapshot && !recorded && !dryRun) {
    try {
      await (dnsServers ? dnsResolver(dnsServers) : systemResolver)('example.com')
    } catch (error) {
      throw new Error(`a real run of a v5 world cannot look up names: ${(error as Error).message}. Nothing was spent. Name DNS servers with --dns <a,b>.`)
    }
  }
  const result = await runFastForward({
    dir,
    days,
    capUsd: cap,
    startMs: localMidnight(timezone, startDate),
    // A v5 dry run has the fake adapter and the act queue (decided 14); a real run has no adapter, as the server has none.
    llm: dryRun ? fakeModel({ build: values.sessions, v5, acts: v5 }) : anthropicClient(),
    ...(v5 && dryRun ? { acts: { crash: actCrash ?? null } } : {}),
    ...(values.sessions ? { sessions: dryRun ? { model: fakeSessionModel(), sandbox: fakeSandbox() } : { model: anthropicSessionModel(new Anthropic()), sandbox: createSandbox() } } : {}),
    fetchImpl: recorded ? recordedFetch(recorded) : snapshot ? snapshotFetch(snapshot) : dryRun ? fakeFetch : (url, init) => fetch(url, init),
    // Only the real web waits out real gaps between requests. On any other web nothing real can be reached but the model's API in a
    // run with real model calls: the network guard refuses the rest, and a refusal is a broken rail.
    ...(snapshot || recorded || dryRun ? { realSleep: async () => undefined, ...(dryRun ? {} : { networkAllow: [modelHost()] }) } : { realWeb: true as const }),
    // A v5 world on the real web: the server's seams, built by the run (search, the fact check's reader, the address check).
    ...(v5 && !snapshot && !recorded && !dryRun ? { realV5: { publicAddresses: values['public-addresses'] ?? process.env.FORKLING_PUBLIC_ADDRESSES ?? '', requireSearch: !values['without-search'], ...(dnsServers ? { dns: dnsServers } : {}) } } : {}),
    ...(recorded ? { v5Web: { search: recordedSearch(recorded), pageReader: recordedPageReader(recorded), resolver: fakeResolver(recorded) } } : {}),
    workCheck: createBrowserChecker(),
    pack: species.pack,
    behaviors: species.behaviors,
    speciesPersona: species.persona,
    engine: `${engine}${dryRun ? ' (dry run)' : ''}`,
    outDir,
    log: (line) => console.log(line),
    ...(values['capture-prompts'] ? { capturePrompts: true } : {}),
    roman: { mode, ...(money ? { money } : {}), ...(hints ? { hints } : {}) },
  })
  console.log(`\n${result.pass ? 'PASS' : 'FAIL'}${result.reasons.length ? `: ${result.reasons.join('; ')}` : ''}`)
  console.log(`spent $${result.spentUsd.toFixed(3)}, ${result.ticks} ticks, ${result.crashes} crashes, ${result.railsBroken.length} rails broken`)
  console.log(`summary: ${result.summaryPath}`)
  return result.pass ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(2)
  },
)

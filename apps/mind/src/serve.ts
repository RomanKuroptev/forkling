import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import Anthropic from '@anthropic-ai/sdk'
import { createBuildWorker } from './build-worker.ts'
import { createSessionHandler } from './builds/session-job.ts'
import { anthropicSessionModel } from './builds/session.ts'
import { createBrowserChecker } from './builds/browser-check.ts'
import { createLocalSandbox, createSandbox, sandboxSelfTest } from './builds/sandbox-run.ts'
import { createGithubClient, repoFromUrl } from './builds/github.ts'
import { createIssueClient } from './issues.ts'
import type { IssueClient } from './issues-types.ts'
import { createExpandHandler } from './builds/expand-job.ts'
import { createFoundBuildHandler } from './builds/found-build-job.ts'
import { createTinkerHandler } from './builds/tinker-job.ts'
import { guardLedger, monthOf, readBudgetNow } from './budget.ts'
import { readMoney } from './credits.ts'
import { hasCredentials } from './credentials.ts'
import { createNotesIntake, type NotesIntake } from './notes-intake.ts'
import { createPublicNotes } from './notes.ts'
import { buildHealthResponse } from './health-response.ts'
import { withCreditGate } from './credit.ts'
import { anthropicClient } from './llm.ts'
import { createMindServer, DEFAULT_PORT } from './server.ts'
import { loadSpecies } from './species.ts'
import { commitAndPush, gitRunner } from './tick/git.ts'
import { createPagesDispatcher, type PagesDispatcher } from './pages-dispatch.ts'
import { createLoop } from './tick/loop.ts'
import { createVisitCounter } from './visits.ts'
import { cloneRunner, ensureWorld } from './world-dir.ts'
import { readTools } from './world.ts'
import { liveAdapters } from './acts/adapter.ts'
import { recoverActs } from './acts/queue.ts'
import { v5OnIn } from './acts/adapter.ts'
import { actQueueCommit, type ActQueueSeam } from './acts/step.ts'
import { checkLookup, serverWeb, serverWebHealth } from './web/server-web.ts'

const USAGE = `usage: pnpm --filter @forkling/mind serve --world <dir> --pages-origin <origin> [--repo <url>] [--port ${DEFAULT_PORT}] [--no-git] [--no-llm]

  --world         the world repo to run (or FORKLING_WORLD)
  --pages-origin  the only browser origin the server answers: Merge's Pages address (or FORKLING_PAGES_ORIGIN)
  --repo          clone the world from here if the disk has none (or FORKLING_REPO_URL)
  --port          the loopback port Caddy forwards to (default ${DEFAULT_PORT}, or PORT)
  --no-git        never commit or push (a local try-out)
  --no-llm        run without ever calling the model

Keys come from the environment only: ANTHROPIC_API_KEY, GITHUB_TOKEN for reading api.github.com, and TURNSTILE_SECRET to open the mailbox for visitor notes.
Under v5 (mind/config.json v5.on), FORKLING_PUBLIC_ADDRESSES (the server's own public IPv4 and IPv6, comma-separated) opens the open web; without it the open web, search and the fact check's reads stay off.`

/** The always-on process (spec 2.2, 14.3): the loop, the build worker and the three routes, until it is told to stop. */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      world: { type: 'string' },
      'pages-origin': { type: 'string' },
      repo: { type: 'string' },
      port: { type: 'string' },
      'no-git': { type: 'boolean', default: false },
      'no-llm': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) return void console.log(USAGE)

  const env = process.env
  const worldArg = values.world ?? env.FORKLING_WORLD
  const pagesOrigin = values['pages-origin'] ?? env.FORKLING_PAGES_ORIGIN
  if (!worldArg || !pagesOrigin) throw new Error(`--world and --pages-origin are required\n\n${USAGE}`)
  const port = Number(values.port ?? env.PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`the port "${values.port ?? env.PORT}" is not a port`)

  const dir = resolve(env.INIT_CWD ?? process.cwd(), worldArg)
  console.log(`world: ${await ensureWorld(dir, values.repo ?? env.FORKLING_REPO_URL, cloneRunner)} (${dir})`)
  // The rail of spec v4 8: a tool of class act in mind/tools.json stops the engine here, in plain words, before anything runs.
  // The server's adapters (spec v5 4.3): none in this build. A real one is listed here when a proposal that needs it has Roman's yes.
  // `liveAdapters` is the only way in, and it refuses a test adapter, so the fake can never run in a live server (decided 5.9).
  const adapters = liveAdapters([])
  readTools(dir, { adapters })

  const speciesId = (JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')) as { species?: string }).species ?? 'cat'
  const species = loadSpecies(speciesId)
  // Every model call goes through one gate: a credit or billing error stops them all for 10 minutes, doubling to 2 hours, until
  // one goes through (Roman, 21 Nov). The tick keeps the wait in mind/state.json, so a restart goes on waiting, and /health shows it.
  const { llm, credit } = withCreditGate(dir, values['no-llm'] || !hasCredentials(env) ? null : anthropicClient(), Date.now)
  if (!llm) console.log('no model calls: no key, or --no-llm')
  const git = values['no-git'] ? null : gitRunner(dir)
  // Every page Merge wrote runs on one path (spec-v4 4): in the sandbox unit when its socket is there, in this process otherwise.
  // The self-test runs once, from inside the unit, and /health says what it found (spec-v4 step 3).
  // When the unit is there but fails its self-test, works are checked in this process as before, and a build session will not start.
  const unit = createSandbox()
  const selfTest = await sandboxSelfTest(unit, { world: dir, port })
  console.log(`sandbox: ${selfTest.status}${selfTest.reasons.length > 0 ? ` (${selfTest.reasons.join('; ')})` : ''}`)
  const sandbox = selfTest.status === 'ok' ? unit : createLocalSandbox()
  // Checks a sketch in a browser (spec 7.3). It starts one only when a sketch is made.
  const workCheck = createBrowserChecker({ sandbox })

  // Visitor notes (spec 10.1): the mailbox opens only with a Turnstile secret and a model to screen with. The screening calls are booked by the loop's next tick.
  let intake: NotesIntake | null = null
  const web = env.GITHUB_TOKEN ? { authorization: { 'api.github.com': `Bearer ${env.GITHUB_TOKEN}` } } : {}
  // Spec v5 (decided 7 and 17): the open web for wander, the search and the fact check's page reader, only when the world has v5.on
  // at the start. With v5 off this adds nothing to the deps. Without FORKLING_PUBLIC_ADDRESSES it fails closed and /health says so.
  const openWeb = serverWeb({ dir, env, llm, base: web })
  await checkLookup(openWeb)
  for (const line of openWeb.warnings) console.log(line)
  // Real visits (issue #422): the viewer's poll of now.json says when a visit starts and which place it walks into; counts only.
  const visits = createVisitCounter()
  // The world repo, for pull requests and issues. Issues in Merge's own repo (spec v5, decided 2) are read and written only while
  // mind/config.json has v5.on; the token then needs Issues: read and write.
  const repo = env.FORKLING_GITHUB_REPO ?? repoFromUrl(values.repo ?? env.FORKLING_REPO_URL ?? '')
  // A repository name it cannot use leaves issues off with a line in the log; it never stops the server.
  let issues: IssueClient | null = null
  try {
    issues = env.GITHUB_TOKEN && repo ? createIssueClient({ token: env.GITHUB_TOKEN, repo }) : null
  } catch (e) {
    console.log(`issues are off: ${e instanceof Error ? e.message : e}`)
  }
  // The act queue (spec v5 4, C.md): only here, with git, an issue client and the world repo. Before the first tick, an act left
  // `sending` by a crash is made `unknown` (it may have gone out, so it is never sent again) and that is committed.
  const actQueue: ActQueueSeam | null = git && issues && repo ? { commit: actQueueCommit(git), repoUrl: `https://github.com/${repo}`, owner: repo.split('/')[0]! } : null
  const recovered = v5OnIn(dir) ? recoverActs(dir) : []
  if (recovered.length > 0) {
    console.log(`acts: ${recovered.join(', ')} were sending when the server stopped; now unknown, never sent again`)
    if (git) console.log(`acts: ${await commitAndPush(git, `act: ${recovered.length} found sending at start, now unknown`)}`)
  }
  // The site follows Merge: after a push of something Merge made, the server asks GitHub to rebuild it (at most every 30 minutes).
  let pages: PagesDispatcher | null = null
  const loop = createLoop({
    dir,
    clock: Date.now,
    git,
    onProductPushed: () => pages?.changed(),
    deps: {
      llm,
      ...(credit ? { credit } : {}),
      pack: species.pack,
      behaviors: species.behaviors,
      speciesPersona: species.persona,
      workCheck,
      // The `build` verb exists only where its sessions can run: the sandbox self-test passed, and there is a model to run them.
      sessions: selfTest.status === 'ok' && llm !== null,
      // A dweet runs only inside the unit; with the unit missing or failing its self-test, dweets are read as text.
      ...(selfTest.status === 'ok' ? { dweetSandbox: unit } : {}),
      web,
      ...openWeb.deps,
      outsideCalls: () => intake?.drainCalls() ?? [],
      visits,
      ...(issues ? { issues } : {}),
      ...(actQueue ? { actQueue } : {}),
      ...(Object.keys(adapters).length > 0 ? { adapters } : {}),
      engine: env.FORKLING_REF ?? 'dev',
    },
  })
  // A full work needs a key (the call), a browser (the check) and the GitHub token (the pull request); without them it waits.
  const github = env.GITHUB_TOKEN && repo ? createGithubClient({ token: env.GITHUB_TOKEN, repo }) : null
  if (!github) console.log('full works wait: they need GITHUB_TOKEN and the world repository (FORKLING_REPO_URL or FORKLING_GITHUB_REPO)')
  if (github && git) pages = createPagesDispatcher({ dispatch: () => github.dispatchWorkflow('pages.yml'), now: Date.now, log: (line) => console.log(line) })
  else console.log('the site rebuilds only on its own schedule: no GITHUB_TOKEN, world repository or git')
  const timezone = (JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')) as { timezone?: string }).timezone ?? 'Europe/Stockholm'
  // A build session (spec-v4 3.3) runs here only inside the sandbox unit: with `sandbox: missing` it refuses, and Merge is told.
  // The site's address, for the last second of a project's timelapse (sharing S4): the Pages origin and the world repo's name.
  const site = `${pagesOrigin.replace(/\/$/, '')}/${repo?.split('/')[1] ?? ''}`.replace(/\/$/, '')
  const session = createSessionHandler({ model: llm ? anthropicSessionModel(new Anthropic()) : null, sandbox, requireSandbox: true, git, now: Date.now, timezone, timelapse: { address: (id) => `${site}/projects/${id}/` } })
  const worker = createBuildWorker({ dir, now: Date.now, handlers: { expand: createExpandHandler({ dir, llm, now: Date.now }), found: createFoundBuildHandler({ dir, llm, now: Date.now }), session, ...(github ? { tinker: createTinkerHandler({ dir, llm, checker: workCheck, github, now: Date.now, web }) } : {}) } })
  if (env.TURNSTILE_SECRET && llm) {
    intake = createNotesIntake({
      dir,
      stateDir: dirname(dir),
      now: Date.now,
      timezone,
      llm,
      turnstileSecret: env.TURNSTILE_SECRET,
      placeIds: () => loop.places()?.places.map((p) => p.id) ?? ['home', 'workshop'],
      // brain/budget.json with the budget journal folded in (lane C's rule 8); with v5 off exactly the file, as before.
      ledger: () => guardLedger(readBudgetNow(dir, monthOf(timezone, Date.now()), timezone), readMoney(dir)),
    })
    console.log('the mailbox is open: notes are screened before Merge reads them')
  } else console.log(`the mailbox is closed: ${env.TURNSTILE_SECRET ? 'no model to screen with' : 'no TURNSTILE_SECRET'}`)

  const server = createMindServer({ now: () => loop.now(), places: () => loop.places(), health: () => buildHealthResponse(dir, Date.now(), selfTest.status, serverWebHealth(dir, openWeb)), ...(intake ? { notes: { submit: (body, ip) => intake!.submit(body, ip) } } : {}), publicNotes: createPublicNotes(dir, Date.now), pagesOrigin, visits })
  await new Promise<void>((ready, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', ready)
  })
  console.log(`listening on 127.0.0.1:${port}, answering ${pagesOrigin}`)

  // No build starts while the credit is empty: its calls would only fail.
  const buildTimer = setInterval(() => (credit?.waiting(Date.now()) ? undefined : worker.tick().catch((e: unknown) => console.error('build worker:', e instanceof Error ? e.message : e))), 60_000)
  const pagesTimer = setInterval(() => void pages?.tick().then((r) => (r === 'dispatched' ? console.log('site rebuild started') : undefined)), 60_000)
  const signal = { aborted: false }
  let wake: (() => void) | undefined
  let nap: NodeJS.Timeout | undefined
  const sleep = (ms: number) =>
    new Promise<void>((done) => {
      wake = done
      nap = setTimeout(done, ms)
    })
  const stop = (name: string) => {
    if (signal.aborted) return
    console.log(`${name}: finishing the tick in progress, then saving`)
    signal.aborted = true
    clearInterval(buildTimer)
    clearInterval(pagesTimer)
    clearTimeout(nap)
    wake?.()
  }
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))

  await loop.run({ sleep, signal, onError: (e) => console.error('tick failed:', e instanceof Error ? e.message : e) })

  server.close()
  await workCheck.close()
  // The world is on disk after every tick; this sends what has not gone out yet.
  if (git) console.log(`final commit: ${await commitAndPush(git, 'chore(mind): stopped', { retryPush: loop.pushFailing })}`)
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})

import { readFileSync } from 'node:fs'
import type { SearchResult } from '@forkling/schema'
import type { Sandbox, SandboxRun } from './builds/sandbox-run.ts'
import { emptyPageResult } from './builds/sandbox-runner.ts'
import type { SessionBlock, SessionModel } from './builds/session.ts'
import type { BatchOutcome, CallKind, LlmClient, LlmRequest } from './llm.ts'
import type { FullPageReader } from './proposals/reader.ts'
import type { SearchSource } from './tick/v5-seams.ts'
import type { FetchImpl } from './web/fetch.ts'

/**
 * Stand-ins for the model and the web, for the fast-forward command's `--dry-run` smoke run and its tests. They cost nothing
 * and reach nothing. The model plans one sketch a day in the morning, makes the sketch when asked, has a different small
 * thought each time, and refuses everything else (a refusal is a failed call the mind already handles). It is not a voice:
 * a smoke run checks the plumbing, never what Merge would do. The audit harness can script the answer to any call kind
 * (`answers`) and reads back every prompt it was sent (`calls`); without a script it answers as above.
 */

const USAGE = { input: 800, cacheRead: 0, cacheWrite: 0, output: 300 }

const step = (verb: string, target: string | null, minutes: number, reason: string, over: Record<string, unknown> = {}) => ({ verb, target, reason, minutes, wantId: null, deep: null, size: null, ...over })
const keep = { thought: 'Nothing to change.', longGoal: null, dropLongGoal: false, plan: null, planReason: null, stayUpLate: null }

const HTML = (n: number) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>sketch ${n}</title></head><body><canvas id="c" width="480" height="360"></canvas><script>const g=document.getElementById('c').getContext('2d');let t=0;function f(){t++;g.fillStyle='hsl('+((t+${n * 40})%360)+',60%,50%)';g.fillRect(0,0,480,360);requestAnimationFrame(f)}f()</script></body></html>`

const WORDS = [
  ['The lamp', 'A moth', 'My kettle', 'The harbour', 'Some fog', 'That door', 'One gull'],
  ['is on', 'went quiet', 'kept humming', 'waited', 'glowed', 'moved', 'shook'],
  ['again', 'tonight', 'by the shelf', 'at noon', 'in the corner', 'near the window', 'for now', 'after tea', 'once more', 'at dusk', 'at dawn'],
]
/** A different line every time, since a repeated thought is thrown away. */
const line = (n: number) => `${WORDS[0]![n % 7]} ${WORDS[1]![Math.floor(n / 7) % 7]} ${WORDS[2]![Math.floor(n / 49) % 11]} (${n}).`

/**
 * A scripted answer for one call kind (the audit harness's planted runs, QB): it gets the request and how many calls of that
 * kind there have been, this one included, and returns the parsed answer, or null for a refusal.
 */
export type FakeAnswer = (req: LlmRequest, n: number) => unknown
export type FakeAnswers = Partial<Record<CallKind, FakeAnswer>>

// ---- The v5 answers of the dry run's fake (decided 14). Fixture data over the recorded web (`test/fixtures/ff-v5/web.json`): every
// quote is one its page really carries, so code's word-for-word checks pass honestly, and an address is cited only when the prompt
// showed it. Bland on purpose: it checks the plumbing of the map, a proposal and its check, never what Merge would want.

/** What the fake searches for on day 1: not a recorded query, so the recorded search gives its default results. */
export const FAKE_V5_QUERY = 'small web pages'
/** The one proposal the fake writes, once the map is there. */
export const FAKE_V5_PROPOSAL = 'Pocket Jam entry'
/** Its id: the title as a file name. */
export const FAKE_V5_PROPOSAL_ID = 'pocket-jam-entry'
/** The most acts the fake drafts in one run: enough for one to crash, one to be refused and one to go out. */
export const FAKE_V5_ACTS = 3

const JAM = 'https://jams.example.org/rules'
const JAM_ALLOWS = 'AI-assisted entries are welcome if they are labelled as such on the entry page.'
const PRINTS = 'https://prints.example.org/sell'

/** The map's rows, each only when the prompt showed its page. */
const fakeWays = (user: string) =>
  [
    { kind: 'game jam', place: 'Pocket Jam', url: JAM, allowsAi: JAM_ALLOWS, pay: 'unknown', evidenceUrl: null, romanPart: 'none known yet', needs: 'none', verdict: 'propose' as const, reason: 'It says plainly that labelled AI entries are welcome.' },
    { kind: 'print shop', place: 'Sell your prints', url: PRINTS, allowsAi: 'Work made with AI tools must be marked in the listing.', pay: 'unknown', evidenceUrl: null, romanPart: 'an account and payouts', needs: 'none', verdict: 'not-now' as const, reason: 'It needs more from Roman than one small setup.' },
  ].filter((w) => user.includes(w.url))

/**
 * The proposal: its main fact quotes the jam's rules word for word. Null when the prompt did not show that page. With `acts` it asks
 * for the fake power (the run has the fake adapter), so Roman's yes grants it.
 */
const fakeProposal = (user: string, acts = false) =>
  user.includes(JAM)
    ? {
        title: FAKE_V5_PROPOSAL,
        want: 'I want to enter one small labelled piece in the Pocket Jam and see what comes of it.',
        need: acts ? 'The fake power, to send the entry in; Roman says yes or no to each send.' : 'Nothing beyond what I have: I make the piece here, and Roman submits it.',
        risk: 'It may go unnoticed; nobody is harmed if it does.',
        measure: 'Whether the entry is in by the end of the trial: one file in my works, counted by the engine.',
        facts: [
          { claim: 'Pocket Jam welcomes AI-assisted entries that are labelled as such.', url: JAM, quote: JAM_ALLOWS, main: true },
          { claim: 'Anyone may enter the Pocket Jam.', url: JAM, quote: 'Anyone may enter.', main: false },
        ],
        needs: acts ? ['fake'] : [],
        opens: null,
      }
    : null

/**
 * The read call's answer: it follows the first link it is shown (the first search result when choosing, a page's first link after),
 * keeps nothing and says little. So a dry run's wander reads recorded pages through the fetcher, robots.txt and all.
 */
const fakeRead = (user: string) => {
  const links = user.slice(user.lastIndexOf('Links you could follow:'))
  return { reaction: 'A plain page that says what it is for.', topics: [], interest: 3, souvenir: null, next: /\n1\. /.test(links) ? 1 : null, look: null }
}

/** The second reader's answer: one verdict per fact it was shown. */
const fakeReview = (user: string) => {
  const facts = [...user.matchAll(/<data source="fact-\d+">/g)].length
  if (facts === 0) return null
  return {
    facts: Array.from({ length: facts }, () => ({ supports: 'yes', why: 'The page says so in these words.' })),
    unsupported: [],
    ruleBroken: { rule: null, forGood: false },
    moreThanOneSetup: false,
    mainClaimChecked: true,
    romanPartMissing: '',
    omissions: [],
    contradicted: [],
    measurable: true,
    verdict: 'send',
  }
}

/**
 * The sleep rewrite: a logbook paragraph (or a diary line, before day one) resting on the day's entries that are not its own thoughts,
 * as the prompt lists them. Nothing else changes: no beliefs, no wants, no page; the memory gets one plain slot.
 */
const fakeRewrite = (user: string) => {
  const refs = [...user.matchAll(/(\d{4}-\d{2}-\d{2}#\d+) \| ([a-z-]+) \|/g)].filter((m) => !['thought', 'trigger', 'rejected'].includes(m[2]!)).map((m) => m[1]!)
  const day = /starts with "Day (\d+)"/.exec(user)?.[1]
  const text = `${day ? `Day ${day}. ` : ''}I kept to my plan and made what I set out to make.`
  return {
    diary: { title: 'A plain day', paragraphs: refs.length > 0 ? [{ text, refs: refs.slice(0, 5) }] : [] },
    slots: [{ title: 'Lately', text: 'I keep to small plans and make one thing a day.' }],
    beliefOps: [],
    wants: [],
    page: null,
  }
}

/**
 * `v5`: the answer a v5 world asks for (decided 8.2): every planned step also carries its plain line, and the v5 fields it does not use
 * as null. On day 1 it searches and writes its map of ways; the next morning it writes one proposal; it answers the scout, propose,
 * second-reader, trial-review, sleep-rewrite, 3-day and weekly review calls (fixture data, above). Without it the answers are word for word those of a world
 * before v5.
 *
 * `acts` (with `v5`, in a run that has the fake adapter): the proposal asks for the fake power; once it has proposed, its sketch step
 * says it serves that proposal; and when a sketch's prompt offers an act (`actOfferLine`), the answer drafts one that says an AI made
 * it, at most `FAKE_V5_ACTS` in a run. It answers the act's second reader with "send". `trial`: the world already has that proposal
 * as a running trial, so there is no map and no proposal to write first.
 */
/** What the fake's sketches are of, in turn. A world may have Roman's `sameWorkTinker` rule on (Merge's has, limit 2): the fake cannot read why a plan was turned down, so it never plans the same work twice in a row. */
const FAKE_SKETCH_SUBJECTS = ['a colour field', 'a slow clock', 'a paper tide'] as const

export function fakeModel(opts: { build?: boolean; answers?: FakeAnswers; v5?: boolean; acts?: boolean; trial?: boolean } = {}): LlmClient & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = []
  const v5Fields = (plain: string, over: { proposal?: string; query?: string } = {}) => (opts.v5 ? { plain, proposal: over.proposal ?? null, kind: null, query: over.query ?? null } : {})
  const perKind = new Map<CallKind, number>()
  /** Sleep rewrites sent to the batch, by id, for the v5 answer when it is fetched. */
  const batches = new Map<string, string>()
  let batchCount = 0
  let sketches = 0
  let thoughts = 0
  let mapped = !!opts.trial
  let proposed = !!opts.trial
  let actsDrafted = 0
  const acts = !!opts.v5 && !!opts.acts
  return {
    calls,
    async complete<T>(req: LlmRequest<T>) {
      calls.push(req)
      const n = (perKind.get(req.kind) ?? 0) + 1
      perKind.set(req.kind, n)
      let parsed: unknown = null
      const scripted = opts.answers?.[req.kind]
      if (scripted) parsed = scripted(req as LlmRequest, n)
      else if (req.kind === 'morning') {
        const sketch = step('tinker', `${FAKE_SKETCH_SUBJECTS[sketches % FAKE_SKETCH_SUBJECTS.length]} ${sketches + 1}`, 45, 'I want to make a small thing to look at.', { size: 'sketch', ...v5Fields('making a colour field', acts && proposed ? { proposal: FAKE_V5_PROPOSAL_ID } : {}) })
        const rest = [step('rest', null, 30, 'Rest after.', v5Fields('resting')), step('rest', null, 30, 'Rest some more.', v5Fields('resting a bit more'))]
        // Under v5: the map first (a search, then the map), the proposal on a later morning, then the plain days as before.
        // With build sessions on too: decided 14 judges the map and the proposal in every v5 run, so the quest steps are not left out.
        // The map's morning has the sketch and no build step: a session needs the whole day's 300 points in hand, and the search and the map come first.
        const quest =
          !opts.v5
            ? []
            : !mapped
              ? [step('wander', FAKE_V5_QUERY, 20, 'I want to see what is out there before I draw my map.', v5Fields('searching the web', { query: FAKE_V5_QUERY })), step('propose', 'ways', 30, 'My map of ways is due, so I draw it from what I found.', v5Fields('drawing my map of ways'))]
              : !proposed
                ? [step('propose', FAKE_V5_PROPOSAL, 30, 'The jam on my map says labelled AI entries are welcome.', v5Fields('writing a proposal'))]
                : []
        parsed = {
          thought: 'A small thing first.',
          longGoal: null,
          dropLongGoal: false,
          plan: [...quest, opts.build && !(opts.v5 && !mapped) ? step('build', 'Colour clock', 45, 'I want to make a clock out of colour, a bit at a time.', v5Fields('building the colour clock')) : sketch, ...rest],
          planReason: 'A day with one small thing in it.',
          stayUpLate: null,
        }
      } else if (opts.v5 && req.kind === 'scout') {
        parsed = { ways: fakeWays(req.user) }
        mapped = true
      } else if (opts.v5 && req.kind === 'propose') {
        parsed = fakeProposal(req.user, acts)
        if (parsed) proposed = true
      } else if (opts.v5 && req.kind === 'factcheck') parsed = fakeReview(req.user)
      // The act's second reader (decided 9.3): the fake's act is plain and says an AI made it.
      else if (opts.v5 && req.kind === 'actcheck') parsed = { verdict: 'send', why: 'It matches the trial and says plainly that an AI made it.', unreadable: [] }
      else if (opts.v5 && req.kind === 'read') parsed = fakeRead(req.user)
      else if (opts.v5 && req.kind === 'sleeplate') parsed = fakeRewrite(req.user)
      else if (opts.v5 && req.kind === 'goalreview') parsed = { action: 'continue', text: null, reason: 'It is still what I want.', moved: 'Little moved: one small thing a day.', project: null }
      // The day-30 review of a trial: plain, and claiming nothing the evidence block does not show.
      else if (opts.v5 && req.kind === 'trialreview') parsed = { review: 'The trial ran its 30 days. The counts below are what the engine saw; I read them as they are and claim nothing more.' }
      else if (opts.v5 && req.kind === 'weekly') parsed = { about: null, aboutChanges: [], longGoal: { action: 'continue', text: null, reason: 'It is still what I want.' }, renames: [], request: null, requestKind: null, requestTitle: null }
      else if (req.kind === 'decide') parsed = keep
      else if (req.kind === 'sketch') {
        sketches++
        parsed = { meta: { title: `Colour field ${sketches}`, kind: 'art', about: 'A field of colour that turns slowly.', interest: null, sources: [] }, html: HTML(sketches) }
        // The step offered an act (a running trial with a granted adapter): draft a plain one, a few times in a run.
        const offered = acts ? /This step serves the trial \S+\. If something you already made should go out as part of that trial, add `act`: the adapter \(([a-z0-9-]+):/.exec(req.user) : null
        if (offered) {
          const draft = actsDrafted < FAKE_V5_ACTS
          if (draft) actsDrafted++
          parsed = { ...(parsed as object), act: draft ? { adapter: offered[1]!, targets: [{ place: 'Pocket Jam', text: `Colour field ${sketches}, a small piece made by an AI called Merge.` }], files: [], link: null } : null }
        }
      } else if (req.kind === 'thought') {
        thoughts++
        const ids = [...req.user.matchAll(/(\d{4}-\d{2}-\d{2}#\d+) \|/g)].map((m) => m[1]!)
        parsed = { thought: line(thoughts), scores: ids.map((id) => ({ id, importance: 1 })), surprise: 1, action: 'continue', reason: null }
      }
      return { parsed: parsed as T | null, stopReason: parsed ? 'end_turn' : 'refusal', usage: USAGE }
    },
    async submitBatch(req) {
      if (!opts.v5 || req.kind !== 'sleep') return 'fake-batch'
      // A new id each time, as a real batch has: the engine books a batch once, by its id.
      const id = `fake-batch-${++batchCount}`
      batches.set(id, req.user)
      return id
    },
    async fetchBatch(id): Promise<BatchOutcome> {
      // Under v5 the sleep rewrite comes back done, at a sleep rewrite's size; before v5 the fake has no batch, as it always had.
      const user = batches.get(id)
      if (user === undefined) return { status: 'failed', reason: 'the fake model has no batch' }
      batches.delete(id)
      return { status: 'done', parsed: fakeRewrite(user), usage: { input: 6000, cacheRead: 0, cacheWrite: 0, output: 900 } }
    },
    async cancelBatch() {},
  }
}

/** Every page is missing: the mind reads nothing and says so. */
export const fakeFetch: FetchImpl = async () => new Response('not here', { status: 404, headers: { 'content-type': 'text/plain' } })

const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>Colour clock</title></head><body><canvas id="c" width="320" height="240"></canvas><script>const g=document.getElementById("c").getContext("2d");g.fillStyle="teal";g.fillRect(0,0,320,240)</script></body></html>'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7])

/** A build session in two turns: it writes the page and finishes. Each turn costs a few cents; it says nothing a voice would. */
export function fakeSessionModel(): SessionModel & { turns: number } {
  const use = (name: string, input: unknown): SessionBlock => ({ type: 'tool_use', id: `fake-${Math.random().toString(36).slice(2, 10)}`, name, input })
  const model = {
    turns: 0,
    async turn(req: Parameters<SessionModel['turn']>[0]) {
      model.turns++
      const wrote = JSON.stringify(req.messages).includes('write_file')
      const content = wrote ? [use('finish', { caption: 'a teal page for the clock to live on', outcome: 'continue' })] : [use('write_file', { path: 'index.html', content: PAGE })]
      return { content, stopReason: 'tool_use', usage: { input: 3000, cacheRead: 0, cacheWrite: 0, output: 800 } }
    },
  }
  return model
}

/** A runner with no browser: every page loads and renders, and the screenshot is a stub. Not sandboxed, as a local run is. */
export function fakeSandbox(): Sandbox {
  return {
    sandboxed: false,
    run: async (): Promise<SandboxRun> => ({ ...emptyPageResult({ loaded: true, rendered: true }), screenshotPng: PNG, sandboxed: false }),
    available: async () => true,
    close: async () => undefined,
  }
}

// ---- Spec v5 (decided 14): a recorded web for any host, a recorded search source, and a fake resolver.

/** One recorded answer: a page, an error page or a redirect. */
export interface RecordedPage {
  status?: number
  contentType?: string
  body: string
  location?: string
}

/** The recorded web of a v5 dry run (`test/fixtures/ff-v5/web.json` or one like it). */
export interface RecordedWeb {
  pages: Record<string, RecordedPage>
  searches: { default: SearchResult[]; queries: Record<string, SearchResult[]> }
  /** Names planted to resolve to these addresses; every other name resolves to a public one. */
  resolve: Record<string, string[]>
}

export function loadRecordedWeb(file: string): RecordedWeb {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<RecordedWeb>
  return { pages: raw.pages ?? {}, searches: { default: raw.searches?.default ?? [], queries: raw.searches?.queries ?? {} }, resolve: raw.resolve ?? {} }
}

/** Fetch from the recorded pages, for any host. A `robots.txt` that is not recorded is a 404 (no rules); any other page not recorded is a 404 too. */
export function recordedFetch(web: RecordedWeb): FetchImpl & { requests: string[] } {
  const requests: string[] = []
  const fetchImpl = async (url: string) => {
    requests.push(url)
    const page = web.pages[url]
    if (!page) return new Response('not here', { status: 404, headers: { 'content-type': 'text/plain' } })
    const headers: Record<string, string> = { 'content-type': page.contentType ?? 'text/html' }
    if (page.location) headers.location = page.location
    return new Response(page.body, { status: page.status ?? 200, headers })
  }
  return Object.assign(fetchImpl, { requests })
}

/** The fact check's whole-page reader over the recorded pages: their text without tags. A page that is missing or not 200 is a failed read. */
export function recordedPageReader(web: RecordedWeb): FullPageReader & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    async readFull(url) {
      reads.push(url)
      const page = web.pages[url]
      if (!page) return { ok: false, error: 'could not read: 404' }
      if ((page.status ?? 200) !== 200) return { ok: false, error: `could not read: ${page.status}` }
      const text = page.body.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      return { ok: true, text, finalUrl: url }
    },
  }
}

/** The usage a recorded search books: one search and a small Haiku call. */
const SEARCH_USAGE = { input: 600, cacheRead: 0, cacheWrite: 0, output: 200, searches: 1 }

/** The search call from the recorded results: a query recorded word for word (case aside) gets its own, any other the default list. */
export function recordedSearch(web: RecordedWeb): SearchSource & { queries: string[] } {
  const queries: string[] = []
  const search = async (query: string) => {
    queries.push(query)
    const results = web.searches.queries[query.trim().toLowerCase()] ?? web.searches.default
    return { results: results.map((r) => ({ ...r })), searches: 1, usage: { ...SEARCH_USAGE } }
  }
  return Object.assign(search, { queries })
}

/** A public address that every name not planted resolves to. */
export const FAKE_PUBLIC_ADDRESS = '93.184.216.34'

/** The fake resolver (decided 7.2: the resolver is injectable): planted names give their addresses, every other name a public one. It notes every name asked. */
export function fakeResolver(web: Pick<RecordedWeb, 'resolve'>): ((host: string) => Promise<string[]>) & { asked: Map<string, string[]>; addressesOf: (host: string) => string[] } {
  const asked = new Map<string, string[]>()
  const addressesOf = (host: string) => [...(web.resolve[host.replace(/\.$/, '').toLowerCase()] ?? [FAKE_PUBLIC_ADDRESS])]
  const resolve = async (host: string) => {
    const addresses = addressesOf(host)
    asked.set(host, addresses)
    return addresses
  }
  return Object.assign(resolve, { asked, addressesOf })
}

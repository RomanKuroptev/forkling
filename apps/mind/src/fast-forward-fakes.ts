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

/**
 * `v5`: the answer a v5 world asks for (decided 8.2): every planned step also carries its plain line, and the v5 fields it does not use
 * as null. Without it the answers are word for word those of a world before v5.
 */
export function fakeModel(opts: { build?: boolean; answers?: FakeAnswers; v5?: boolean } = {}): LlmClient & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = []
  const v5Fields = (plain: string) => (opts.v5 ? { plain, proposal: null, kind: null, query: null } : {})
  const perKind = new Map<CallKind, number>()
  let sketches = 0
  let thoughts = 0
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
        parsed = {
          thought: 'A small thing first.',
          longGoal: null,
          dropLongGoal: false,
          plan: [opts.build ? step('build', 'Colour clock', 45, 'I want to make a clock out of colour, a bit at a time.', v5Fields('building the colour clock')) : step('tinker', `a colour field ${sketches + 1}`, 45, 'I want to make a small thing to look at.', { size: 'sketch', ...v5Fields('making a colour field') }), step('rest', null, 30, 'Rest after.', v5Fields('resting')), step('rest', null, 30, 'Rest some more.', v5Fields('resting a bit more'))],
          planReason: 'A day with one small thing in it.',
          stayUpLate: null,
        }
      } else if (req.kind === 'decide') parsed = keep
      else if (req.kind === 'sketch') {
        sketches++
        parsed = { meta: { title: `Colour field ${sketches}`, kind: 'art', about: 'A field of colour that turns slowly.', interest: null, sources: [] }, html: HTML(sketches) }
      } else if (req.kind === 'thought') {
        thoughts++
        const ids = [...req.user.matchAll(/(\d{4}-\d{2}-\d{2}#\d+) \|/g)].map((m) => m[1]!)
        parsed = { thought: line(thoughts), scores: ids.map((id) => ({ id, importance: 1 })), surprise: 1, action: 'continue', reason: null }
      }
      return { parsed: parsed as T | null, stopReason: parsed ? 'end_turn' : 'refusal', usage: USAGE }
    },
    async submitBatch() {
      return 'fake-batch'
    },
    async fetchBatch(): Promise<BatchOutcome> {
      return { status: 'failed', reason: 'the fake model has no batch' }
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

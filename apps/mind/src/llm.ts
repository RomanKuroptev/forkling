import Anthropic from '@anthropic-ai/sdk'
import { transformJSONSchema } from '@anthropic-ai/sdk/lib/transform-json-schema'
import { z } from 'zod'
import type { ModelId, Usage } from './budget.ts'

/** What a call is for. Goes into the ledger, and lets a test fake answer each kind in turn. */
export type CallKind =
  | 'morning' | 'weekly' | 'goalreview' | 'decide' | 'sleep' | 'read' | 'art' | 'vision' | 'design' | 'voice' | 'thought' | 'tinker' | 'repair' | 'sketch' | 'rework' | 'tend' | 'revisit' | 'expand' | 'found' | 'foundbuild' | 'reflection' | 'sleeplate' | 'screen' | 'reply' | 'session'
  // Spec v5 (decided 9): the only call with a tool is `search`, and its only tool is web search.
  | 'search' | 'propose' | 'factcheck' | 'notecheck' | 'actcheck' | 'trialreview' | 'scout' | 'fieldnote' | 'buildplan' | 'buildreview'

/** The v5 call kinds (decided 9), for lists and tests. */
export const V5_CALL_KINDS = ['search', 'propose', 'factcheck', 'notecheck', 'actcheck', 'trialreview', 'scout', 'fieldnote', 'buildplan', 'buildreview'] as const satisfies readonly CallKind[]

/** The only tool a call may carry (spec v5 2.2.3), and only a `search` call. A type here; lane A builds the call. */
export type LlmTool = 'web_search'

/** A picture for the model to look at: the eye-cam frame. */
export interface LlmImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
  base64: string
}

/** What a 512 px frame costs in input tokens, near enough for a budget guard. */
export const IMAGE_TOKENS = 350

/**
 * A request. `tools` may be set only on a `search` call and holds only web search (spec v5 2.2.3, decided 9.2): with `K` inferred from
 * a literal `kind`, any other kind with `tools` does not compile, and a request typed with the default `K` (any kind) cannot carry it.
 */
export interface LlmRequest<T = unknown, K extends CallKind = CallKind> {
  kind: K
  /** Only a `search` call: `['web_search']`. */
  tools?: [K] extends ['search'] ? readonly ['web_search'] : never
  model: ModelId
  /** The stable prefix: persona, verbs, rules. Cached. */
  system: string
  /** Everything that changes from call to call. */
  user: string
  /** Pictures that come before the text of `user`. */
  images?: readonly LlmImage[]
  maxTokens: number
  effort: 'low' | 'medium'
  /** `off` sends `thinking: {type: 'disabled'}`. Only for Haiku at low effort; Sonnet's thinking cannot be switched off. */
  thinking?: 'off'
  /** `off` sends the system block without `cache_control` (`cacheFor`): a prefix nothing reads again is not paid for as a cache write. */
  cache?: 'off'
  /** The shape of the answer, as structured output. */
  schema: z.ZodType<T>
}

/** Effort per call kind (spec 13). The calls that decide, reflect or review think at medium; the rest are low. */
const MEDIUM_KINDS: ReadonlySet<CallKind> = new Set(['morning', 'decide', 'weekly', 'goalreview', 'tinker', 'repair', 'sketch', 'tend', 'found', 'reflection', 'scout', 'propose', 'trialreview', 'buildplan', 'buildreview'])
export const effortFor = (kind: CallKind): 'low' | 'medium' => (MEDIUM_KINDS.has(kind) ? 'medium' : 'low')

/** Haiku 5.5 thinks by default and accepts `disabled` at effort `high` or below, so low-effort Haiku rows run without it (spec 13). */
export const thinkingFor = (model: ModelId, effort: 'low' | 'medium'): 'off' | undefined => (model === 'claude-haiku-5-5' && effort === 'low' ? 'off' : undefined)

/**
 * The Sonnet and Opus call kinds whose system block is not cached under v5: a 5-minute cache write costs 1.25 times the input price and a
 * read 0.05 times, so caching pays only when more than about one call in five reads (0.25 / 1.2). These kinds come hours apart by design,
 * so each call only wrote. Counted in the six real fast-forward runs of 14 December 2026 (calls that read the cache, of all calls; a
 * fast-forward packs a day into minutes, so the live server reads less often than this):
 *
 * | kind       | model  | read  | why it cannot read                                                                         |
 * | ---------- | ------ | ----- | ------------------------------------------------------------------------------------------ |
 * | reflection | Sonnet | 2/13  | hours apart; both reads were two reflections inside five real minutes of a fast run        |
 * | sleep      | Sonnet | 0/14  | one batch a night                                                                          |
 * | sleeplate  | Sonnet | 1/6   | at most one a morning; the read was another run's write at the same moment                 |
 * | goalreview | Sonnet | 0/3   | every third day                                                                            |
 * | weekly     | Sonnet | 0/2   | once a week                                                                                |
 * | expand     | Sonnet | 0/2   | one call per build job, far apart                                                          |
 * | scout      | Opus   | 1/14  | at most a few a day; the read was another run's write                                      |
 * | propose    | Opus   | 0/11  | the shorter try follows in seconds but has its own system prompt (4,509 then 4,243 tokens) |
 * | factcheck  | Sonnet | 1/5   | one per proposal sent to the check; a 739-token prefix                                     |
 *
 * Kept cached: sketch (41/63: sketches come in pairs), repair (1/1: seconds after the page it repairs, same system prompt), a morning
 * plan on Sonnet (1/4: a plan turned down is asked again at once), every Haiku call (276 of 336 read), and every kind none of the runs
 * made (tinker, found, rework, reply, notecheck, actcheck, trialreview, fieldnote, buildplan, buildreview): no numbers, no change.
 */
export const V5_UNCACHED_KINDS: ReadonlySet<CallKind> = new Set(['reflection', 'sleep', 'sleeplate', 'goalreview', 'weekly', 'expand', 'scout', 'propose', 'factcheck'])

/** Whether a call's system block is cached: `off` only under v5, for a kind of `V5_UNCACHED_KINDS`, and never for Haiku. With v5 off every call caches, as before. */
export const cacheFor = (kind: CallKind, model: ModelId, v5: boolean): 'off' | undefined => (v5 && model !== 'claude-haiku-5-5' && V5_UNCACHED_KINDS.has(kind) ? 'off' : undefined)

/** Why a call that came back gave no answer (spec 11.3). A refusal is never retried with the same input. */
export type StopFailure = 'refusal' | 'cut_off' | 'unparsed'
export function stopFailure(stopReason: string | null, parsed: unknown): StopFailure | null {
  if (stopReason === 'refusal') return 'refusal'
  if (parsed !== null && parsed !== undefined) return null
  return stopReason === 'max_tokens' ? 'cut_off' : 'unparsed'
}

export interface LlmResult<T = unknown> {
  /** Null when the model refused, ran out of tokens or returned something that doesn't fit the schema. */
  parsed: T | null
  /** Why the text did not parse (not JSON, or the first schema issues), for the tick log. Absent when it parsed. */
  parseError?: string
  usage: Usage
  stopReason: string | null
}

/**
 * A web search call (spec v5 2.2, decided 7.11): Haiku with the web search tool and nothing else. The search half of this file is
 * lane A's. There is no structured output on it (the API refuses citations with `output_config.format`); the code reads the tool's
 * own result blocks and citations, never an address the model typed.
 */
export interface SearchRequest {
  kind: 'search'
  tools: readonly ['web_search']
  /** Only Haiku searches (decided 9). */
  model: 'claude-haiku-5-5'
  system: string
  user: string
  /** Plain hostnames the search must never return (the blocklist's hosts). */
  blockedDomains: readonly string[]
  /** Searches the call may run. */
  maxUses: number
  maxTokens: number
}

/** One result as the tool gave it, before code checks it. `cited` is the text of a citation that points at it, if any. */
export interface SearchHit {
  url: string
  title: string
  pageAge: string | null
  cited: string | null
}

export interface SearchCallResult {
  hits: SearchHit[]
  /** The tool's error codes, such as `too_many_requests` (a failed search is not billed). */
  errors: string[]
  /** The queries the model actually sent, for the log. */
  queries: string[]
  usage: Usage
  stopReason: string | null
}

/** Search is switched off for the organisation (a 400 that says web search is not enabled). A plain state; nothing is booked. */
export class SearchOffError extends Error {
  constructor(message = 'web search is not enabled for this organisation') {
    super(message)
    this.name = 'SearchOffError'
  }
}

/** The tool version (decided 7.11): `web_search_20260318`, called directly so no code execution is provisioned: search alone. */
export const WEB_SEARCH_TOOL = 'web_search_20260318' as const

/** The request body of a search call. */
export function searchParams(request: SearchRequest) {
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    system: [{ type: 'text' as const, text: request.system }],
    messages: [{ role: 'user' as const, content: request.user }],
    output_config: { effort: 'low' as const },
    thinking: { type: 'disabled' as const },
    tools: [
      {
        type: WEB_SEARCH_TOOL,
        name: 'web_search' as const,
        max_uses: request.maxUses,
        allowed_callers: ['direct' as const],
        ...(request.blockedDomains.length > 0 ? { blocked_domains: [...request.blockedDomains] } : {}),
      },
    ],
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/**
 * The hits of a search response, read from its blocks: each `web_search_result` in a `web_search_tool_result`, with the first
 * citation (`web_search_result_location`) whose address is the same. A result block that is an error gives its code. Nothing
 * is taken from the model's own text.
 */
export function searchHitsOf(content: readonly unknown[]): { hits: SearchHit[]; errors: string[]; queries: string[] } {
  const hits: SearchHit[] = []
  const errors: string[] = []
  const queries: string[] = []
  const cited = new Map<string, string>()
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type === 'server_tool_use' && block.name === 'web_search' && isRecord(block.input)) {
      const q = str(block.input.query)
      if (q) queries.push(q)
    }
    if (block.type === 'text' && Array.isArray(block.citations)) {
      for (const c of block.citations) {
        if (!isRecord(c) || c.type !== 'web_search_result_location') continue
        const url = str(c.url)
        const text = str(c.cited_text)
        if (url && text && !cited.has(url)) cited.set(url, text)
      }
    }
  }
  for (const block of content) {
    if (!isRecord(block) || block.type !== 'web_search_tool_result') continue
    if (Array.isArray(block.content)) {
      for (const r of block.content) {
        if (!isRecord(r) || r.type !== 'web_search_result') continue
        const url = str(r.url)
        if (!url) continue
        hits.push({ url, title: str(r.title) ?? '', pageAge: str(r.page_age), cited: null })
      }
    } else if (isRecord(block.content)) {
      errors.push(str(block.content.error_code) ?? 'unknown')
    }
  }
  return { hits: hits.map((h) => ({ ...h, cited: cited.get(h.url) ?? null })), errors, queries }
}

/** True for the 400 the API sends when an administrator switched web search off. */
export function isSearchOff(error: unknown): boolean {
  const status = (error as { status?: unknown })?.status
  const message = error instanceof Error ? error.message : String(error)
  return status === 400 && /web.?search/i.test(message) && /not (been )?enabled|disabled/i.test(message)
}

export type BatchOutcome =
  | { status: 'pending' }
  | { status: 'failed'; reason: string }
  | { status: 'done'; parsed: unknown; usage: Usage }

/** The mind talks to a model only through this, so tests can swap in a fake. */
export interface LlmClient {
  complete<T, K extends CallKind = CallKind>(request: LlmRequest<T, K>): Promise<LlmResult<T>>
  /** Queues one request on the Batch API (half price, answered within a day) and returns its id. */
  submitBatch(request: LlmRequest): Promise<string>
  fetchBatch(id: string, schema: z.ZodType): Promise<BatchOutcome>
  /** Cancels a batch that is still running, so a request that has gone late can be run as a normal call without being paid for twice. */
  cancelBatch(id: string): Promise<void>
  /** A web search call (lane A). Throws `SearchOffError` when search is off for the organisation. Fakes may leave it out. */
  search?(request: SearchRequest): Promise<SearchCallResult>
}

const BATCH_REQUEST_ID = 'request'

/** The user turn of a call: plain text, or the pictures followed by the text. */
export function userContent(user: string, images: readonly LlmImage[] = []) {
  if (images.length === 0) return user
  return [
    ...images.map((image) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: image.mediaType, data: image.base64 } })),
    { type: 'text' as const, text: user },
  ]
}

function usageOf(u: { input_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; output_tokens: number }): Usage {
  return { input: u.input_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, output: u.output_tokens }
}

/** A search call's usage: its tokens and `usage.server_tool_use.web_search_requests`, the searches billed. */
export function searchUsageOf(u: Parameters<typeof usageOf>[0] & { server_tool_use?: { web_search_requests?: number | null } | null }): Usage {
  return { ...usageOf(u), searches: u.server_tool_use?.web_search_requests ?? 0 }
}

type SchemaNode = Record<string, unknown>
const isNode = (v: unknown): v is SchemaNode => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Calls `visit` on each pair of nodes the SDK's transform keeps in the same place (`oneOf` becomes `anyOf`). */
function walkPairs(raw: SchemaNode, strict: SchemaNode, visit: (raw: SchemaNode, strict: SchemaNode) => void): void {
  visit(raw, strict)
  const defs = raw.$defs
  if (isNode(defs) && isNode(strict.$defs)) for (const [name, def] of Object.entries(defs)) if (isNode(def) && isNode(strict.$defs[name])) walkPairs(def, strict.$defs[name] as SchemaNode, visit)
  if (raw.$ref !== undefined) return
  const variants = (raw.anyOf ?? raw.oneOf ?? raw.allOf) as unknown
  const strictVariants = (strict.anyOf ?? strict.allOf) as unknown
  if (Array.isArray(variants) && Array.isArray(strictVariants)) variants.forEach((v, i) => isNode(v) && isNode(strictVariants[i]) && walkPairs(v, strictVariants[i] as SchemaNode, visit))
  if (isNode(raw.properties) && isNode(strict.properties)) {
    for (const [key, prop] of Object.entries(raw.properties)) if (isNode(prop) && isNode(strict.properties[key])) walkPairs(prop, strict.properties[key] as SchemaNode, visit)
  }
  if (isNode(raw.items) && isNode(strict.items)) walkPairs(raw.items, strict.items, visit)
}

/**
 * The structured-output format for a schema. The SDK's `zodOutputFormat` (1.3.0) moves `enum` and `const` into the
 * description as text, so the API never enforced them: a sketch whose kind was not one of the six parsed as nothing and was
 * lost (R1 fast-forward, 22 and 25 November). The API supports both, so they are put back where the zod schema has them.
 */
export function outputFormat(schema: z.ZodType): { type: 'json_schema'; schema: SchemaNode } {
  const raw = z.toJSONSchema(schema, { reused: 'ref' }) as SchemaNode
  const stripped = structuredClone(raw)
  // Taken out before the transform, so it does not write them into the description, and put back after.
  walkPairs(stripped, stripped, (node) => {
    delete node.enum
    delete node.const
  })
  const strict = transformJSONSchema(stripped) as SchemaNode
  walkPairs(raw, strict, (from, to) => {
    if (Array.isArray(from.enum)) to.enum = from.enum
    if (from.const !== undefined) to.const = from.const
  })
  return { type: 'json_schema', schema: strict }
}

/** The answer's text checked against the schema, or why it does not fit (the first three issues). */
export function parseAnswer<T>(text: string, schema: z.ZodType<T>): { parsed: T | null; error?: string } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { parsed: null, error: 'the answer is not JSON' }
  }
  const checked = schema.safeParse(json)
  if (checked.success) return { parsed: checked.data }
  const issues = checked.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
  return { parsed: null, error: issues.join('; ') }
}

/** The request body shared by a live call and a batched one. The prefix is identical on every call, so cache it (unless `cache` is `off`). */
export function requestParams(request: LlmRequest) {
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    system: [{ type: 'text' as const, text: request.system, ...(request.cache === 'off' ? {} : { cache_control: { type: 'ephemeral' as const } }) }],
    messages: [{ role: 'user' as const, content: userContent(request.user, request.images) }],
    output_config: { effort: request.effort, format: outputFormat(request.schema) },
    ...(request.thinking === 'off' ? { thinking: { type: 'disabled' as const } } : {}),
  }
}

/** The real thing. Reads `ANTHROPIC_API_KEY` (or whatever the SDK finds) from the environment. */
export function anthropicClient(client: Anthropic = new Anthropic()): LlmClient {
  const params = requestParams
  return {
    async complete<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
      // `messages.parse` throws when the answer stops in the middle of its JSON, and then neither the stop reason nor the cost
      // gets back (a tend that ran out of tokens showed as "call failed" and was never booked). So the text is parsed here, as
      // a batch result is: a cut-off answer is a null with its stop reason and usage.
      // Every call streams and keeps only the final message: the SDK refuses a call without streaming whose `max_tokens` could
      // take over 10 minutes (more than about 21,000 tokens), so a full-size tinker at 24,000 always failed (issue #376).
      // The request, the answer and the usage are the same either way.
      const response = await client.messages.stream(params(request)).finalMessage()
      const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
      const { parsed, error } = parseAnswer(text, request.schema)
      return { parsed, ...(error ? { parseError: error } : {}), stopReason: response.stop_reason, usage: usageOf(response.usage) }
    },
    async submitBatch(request) {
      const batch = await client.messages.batches.create({ requests: [{ custom_id: BATCH_REQUEST_ID, params: params(request) }] })
      return batch.id
    },
    async cancelBatch(id) {
      await client.messages.batches.cancel(id)
    },
    async fetchBatch(id, schema) {
      const batch = await client.messages.batches.retrieve(id)
      if (batch.processing_status !== 'ended') return { status: 'pending' }
      for await (const item of await client.messages.batches.results(id)) {
        if (item.result.type !== 'succeeded') return { status: 'failed', reason: item.result.type }
        const message = item.result.message
        const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
        return { status: 'done', parsed: parseAnswer(text, schema).parsed, usage: usageOf(message.usage) }
      }
      return { status: 'failed', reason: 'no result' }
    },
    async search(request) {
      // No retries by the SDK: each try could be a billed search whose usage would be lost (#534 review).
      const send = (r: SearchRequest) => client.messages.create(searchParams(r), { maxRetries: 0 })
      let response
      try {
        response = await send(request)
      } catch (error) {
        if (isSearchOff(error)) throw new SearchOffError()
        // Another 400 (a domain entry the API refused, say) is tried once more without the list: code filters the results anyway.
        if ((error as { status?: unknown })?.status !== 400 || request.blockedDomains.length === 0) throw error
        try {
          response = await send({ ...request, blockedDomains: [] })
        } catch (again) {
          if (isSearchOff(again)) throw new SearchOffError()
          throw again
        }
      }
      // A `pause_turn` is not continued: the call keeps what it found, so one search costs at most one request.
      return { ...searchHitsOf(response.content), usage: searchUsageOf(response.usage), stopReason: response.stop_reason }
    },
  }
}

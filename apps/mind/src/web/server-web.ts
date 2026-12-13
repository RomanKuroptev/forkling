import { isIP } from 'node:net'
import type { LlmClient } from '../llm.ts'
import type { FullPageReader } from '../proposals/reader.ts'
import { v5OnIn } from '../acts/adapter.ts'
import { readMindConfig } from '../tick/variety.ts'
import { createFetcher, plainFailure, type FetcherOptions, type OpenWeb } from './fetch.ts'
import { createSearchSource, type SearchSource } from './search.ts'
import { readFullText } from './sources/general.ts'

/**
 * The server's open web (spec v5 2.1 and 2.2, decided 7 and 17), for `serve.ts` to spread into the loop's deps. Decided once, when the
 * server starts:
 * - `v5.on` off: nothing at all, so the deps are exactly what they were before v5.
 * - `v5.on` and `FORKLING_PUBLIC_ADDRESSES` holds the server's own addresses: `openWeb` (the tick gives it to the wander fetcher only
 *   while that tick's config has `v5.on`, with that tick's blocklist), `search` (when there is a model) and `pageReader`.
 * - `v5.on` without those addresses, or with an entry that is not an address: fails closed. No open web, no search, no page reader,
 *   and a warning for the log and `/health`. Merge keeps the allowlist it had before v5.
 * The open fetcher is pinned to the checked address by default (`createFetcher`); only a test passes `unpinnedForTests`.
 */
export interface ServerWeb {
  deps: { openWeb?: Pick<OpenWeb, 'selfAddresses'>; search?: SearchSource; pageReader?: FullPageReader }
  /** Plain lines for the server's log and `/health`: why a part of the open web is off. */
  warnings: string[]
  /** Whether the world had `v5.on` when the server started. */
  v5AtStart: boolean
}

export const NO_ADDRESSES = 'the open web is off: FORKLING_PUBLIC_ADDRESSES is not set'
export const BAD_ADDRESS = 'the open web is off: FORKLING_PUBLIC_ADDRESSES has an entry that is not an IP address'
export const NO_MODEL_SEARCH = 'search is off: there is no model'
export const V5_AFTER_START = 'the open web is off until the server restarts: v5.on was set after it started'

/** The server's own public addresses, or why there are none to use. Every entry must be an address: one that is not fails it all. */
function ownAddresses(env: Readonly<Record<string, string | undefined>>): string[] | typeof NO_ADDRESSES | typeof BAD_ADDRESS {
  const entries = (env.FORKLING_PUBLIC_ADDRESSES ?? '')
    .split(',')
    .map((a) => a.trim().toLowerCase())
    .filter((a) => a !== '')
  if (entries.length === 0) return NO_ADDRESSES
  if (entries.some((a) => isIP(a) === 0)) return BAD_ADDRESS
  return entries
}

export function serverWeb(o: {
  dir: string
  env: Readonly<Record<string, string | undefined>>
  llm: LlmClient | null
  /** The fetcher options the server already uses (`deps.web`); a test adds its fake fetch, resolver and `unpinnedForTests`. */
  base: Omit<FetcherOptions, 'paused' | 'open'>
}): ServerWeb {
  if (!v5OnIn(o.dir)) return { deps: {}, warnings: [], v5AtStart: false }
  const addresses = ownAddresses(o.env)
  if (typeof addresses === 'string') return { deps: {}, warnings: [addresses], v5AtStart: true }
  const blocklist = () => readMindConfig(o.dir).config.blocklist
  const pageReader: FullPageReader = {
    async readFull(url) {
      // Only while v5 is on: a world switched off without a restart reads nothing more on the open web.
      if (!v5OnIn(o.dir)) return { ok: false, error: 'could not read: the open web is off' }
      const fetcher = createFetcher({ ...o.base, open: { blocklist: blocklist(), selfAddresses: addresses } })
      try {
        const got = await readFullText(fetcher, url)
        return { ok: true, text: got.text, finalUrl: got.url }
      } catch (error) {
        return { ok: false, error: plainFailure(error) }
      }
    },
  }
  const llm = o.llm
  // The blocklist sent with a search is the world's at the time of the call, as the tick's own check uses.
  const search: SearchSource | undefined = llm ? (query) => createSearchSource({ llm, blocklist: blocklist() })(query) : undefined
  return {
    deps: { openWeb: { selfAddresses: addresses }, pageReader, ...(search ? { search } : {}) },
    warnings: search ? [] : [NO_MODEL_SEARCH],
    v5AtStart: true,
  }
}

/** The open web's lines for `/health`, while the world has `v5.on` now. */
export function serverWebHealth(dir: string, web: ServerWeb): string[] {
  if (!v5OnIn(dir)) return []
  return web.v5AtStart ? web.warnings : [V5_AFTER_START]
}

import { existsSync, readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { LlmClient } from '../llm.ts'
import type { FullPageReader } from '../proposals/reader.ts'
import { v5OnIn } from '../acts/adapter.ts'
import { readMindConfig } from '../tick/variety.ts'
import { addressKeys, isPublicAddress, systemResolver, type Resolver } from './address.ts'
import { createFetcher, MAX_PAUSED_HOSTS, plainFailure, type FetcherOptions, type OpenWeb } from './fetch.ts'
import { createSearchSource, type SearchSource } from './search.ts'
import { readFullText } from './sources/general.ts'

/**
 * The server's open web (spec v5 2.1 and 2.2, decided 7 and 17), for `serve.ts` to spread into the loop's deps. Decided once, when the
 * server starts:
 * - `v5.on` off: nothing at all, so the deps are exactly what they were before v5.
 * - `v5.on` and `FORKLING_PUBLIC_ADDRESSES` holds the server's own public addresses: `openWeb` (the tick gives it to the wander fetcher
 *   only while that tick's config has `v5.on`, with that tick's blocklist), `search` (when there is a model) and `pageReader`. The
 *   addresses refused as the server's own are the listed ones joined with every public address on the machine's interfaces, so a
 *   family the variable lacks is still refused.
 * - `v5.on` without the variable, or with an entry that is not a public IP address (a host name, a private, loopback, mapped or
 *   zoned address): fails closed. No open web, no search, no page reader, and a warning for the log and `/health`. Merge keeps the
 *   allowlist it had before v5. This replaces decided 15.9's "unset, that one item is skipped" (the coordinator, 13 December).
 * The open fetcher is pinned to the checked address by default (`createFetcher`); only a test passes `unpinnedForTests`.
 * No address is ever written into a warning, a log line or the repo.
 */
export interface OpenWebDep extends Pick<OpenWeb, 'selfAddresses'> {
  /** The hosts the page reader found paused (429 or 403), still paused now: the tick merges them into `mind.pausedHosts`. */
  pauses?: () => Record<string, string>
}

export interface ServerWeb {
  deps: { openWeb?: OpenWebDep; search?: SearchSource; pageReader?: FullPageReader }
  /** Plain lines for the server's log and `/health`: why a part of the open web is off. Never an address. */
  warnings: string[]
  /** Whether the world had `v5.on` when the server started. */
  v5AtStart: boolean
}

/** The machine's interfaces as `os.networkInterfaces()` gives them; injectable for tests. */
export type Interfaces = () => Readonly<Record<string, readonly { address: string; family: string | number; internal: boolean }[] | undefined>>

export const NO_ADDRESSES = 'the open web is off: FORKLING_PUBLIC_ADDRESSES is not set'
export const BAD_ADDRESS = 'the open web is off: FORKLING_PUBLIC_ADDRESSES has an entry that is not an IP address'
export const NOT_PUBLIC = 'the open web is off: FORKLING_PUBLIC_ADDRESSES has an entry that is not a public IP address'
export const NO_MODEL_SEARCH = 'search is off: there is no model'
export const V5_AFTER_START = 'the open web is off until the server restarts: v5.on was set after it started'
/** The fast-forward's line when it runs with no list (`withoutList`): what is refused and what is not known. Never an address. */
export const NO_LIST_RUN = "no public addresses were given: private ranges and this machine's own public interface addresses are refused; a router's public address is not known, so it is not"
export const MISSING_FAMILY = (family: 4 | 6): string => `FORKLING_PUBLIC_ADDRESSES has no IPv${family} address, but this machine has a public one (it is refused all the same)`

/**
 * Why one entry of the variable cannot be used, or null for a plain public address: an address (a zone id makes it none), public by
 * decided 7.1, and an IPv6 address that carries no IPv4 one (mapped, compatible, NAT64 or 6to4).
 */
function entryProblem(entry: string): typeof BAD_ADDRESS | typeof NOT_PUBLIC | null {
  const kind = isIP(entry.split('%')[0]!)
  if (kind === 0) return BAD_ADDRESS
  if (entry.includes('%') || !isPublicAddress(entry)) return NOT_PUBLIC
  if (kind === 6 && addressKeys(entry).length !== 1) return NOT_PUBLIC
  return null
}

/** The server's own public addresses from the variable, or why there are none to use. One bad entry fails it all. */
function listedAddresses(env: Readonly<Record<string, string | undefined>>): string[] | typeof NO_ADDRESSES | typeof BAD_ADDRESS | typeof NOT_PUBLIC {
  const entries = (env.FORKLING_PUBLIC_ADDRESSES ?? '')
    .split(',')
    .map((a) => a.trim().toLowerCase())
    .filter((a) => a !== '')
  if (entries.length === 0) return NO_ADDRESSES
  const problems = entries.map(entryProblem)
  // A host name anywhere is said first; otherwise an address that is not public.
  if (problems.includes(BAD_ADDRESS)) return BAD_ADDRESS
  if (problems.includes(NOT_PUBLIC)) return NOT_PUBLIC
  return entries
}

/** Every public address on the machine's interfaces (zone ids taken off), with its family. */
function machineAddresses(interfaces: Interfaces): { address: string; family: 4 | 6 }[] {
  const found: { address: string; family: 4 | 6 }[] = []
  let all: ReturnType<Interfaces>
  try {
    all = interfaces()
  } catch {
    return found
  }
  for (const list of Object.values(all)) {
    for (const info of list ?? []) {
      if (info.internal) continue
      const address = info.address.split('%')[0]!.toLowerCase()
      const family = isIP(address)
      if ((family === 4 || family === 6) && isPublicAddress(address)) found.push({ address, family })
    }
  }
  return found
}

/** Two sets of paused hosts as one: each host at its later end, at most `MAX_PAUSED_HOSTS` (the latest kept). */
export function laterPauses(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): Record<string, string> {
  const merged = new Map<string, string>(Object.entries(a))
  for (const [host, until] of Object.entries(b)) {
    const had = merged.get(host)
    if (had === undefined || Date.parse(until) > Date.parse(had)) merged.set(host, until)
  }
  return Object.fromEntries([...merged].sort((x, y) => Date.parse(y[1]) - Date.parse(x[1])).slice(0, MAX_PAUSED_HOSTS))
}

/** `mind/state.json`'s paused hosts, or none when it cannot be read. */
function pausedOnDisk(dir: string): Record<string, string> {
  const full = join(dir, 'mind/state.json')
  if (!existsSync(full)) return {}
  try {
    const raw = (JSON.parse(readFileSync(full, 'utf8')) as { pausedHosts?: unknown }).pausedHosts
    if (!raw || typeof raw !== 'object') return {}
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && !Number.isNaN(Date.parse(e[1]))))
  } catch {
    return {}
  }
}

export function serverWeb(o: {
  dir: string
  env: Readonly<Record<string, string | undefined>>
  llm: LlmClient | null
  /** The fetcher options the server already uses (`deps.web`); a test adds its fake fetch, resolver and `unpinnedForTests`. */
  base: Omit<FetcherOptions, 'paused' | 'open'>
  /** The machine's network interfaces (`os.networkInterfaces` by default). */
  interfaces?: Interfaces
  /**
   * Only the fast-forward on a developer's machine sets this, never the server: with the variable not set at all, the open web opens
   * all the same, refusing private ranges (as always) and the machine's own public interface addresses, and says so (`NO_LIST_RUN`).
   * A variable that is set and has a bad entry still fails closed.
   */
  withoutList?: true
}): ServerWeb {
  if (!v5OnIn(o.dir)) return { deps: {}, warnings: [], v5AtStart: false }
  const fromEnv = listedAddresses(o.env)
  const noList = fromEnv === NO_ADDRESSES && o.withoutList === true
  if (typeof fromEnv === 'string' && !noList) return { deps: {}, warnings: [fromEnv], v5AtStart: true }
  const listed = typeof fromEnv === 'string' ? [] : fromEnv
  // The machine's own public addresses are refused too, so a family the variable lacks is never read. The variable stays required:
  // behind NAT the interfaces show no public address at all.
  const machine = machineAddresses(o.interfaces ?? (networkInterfaces as Interfaces))
  const known = new Set(listed.flatMap(addressKeys))
  const addresses = [...listed]
  for (const m of machine) {
    if (addressKeys(m.address).some((k) => known.has(k))) continue
    addressKeys(m.address).forEach((k) => known.add(k))
    addresses.push(m.address)
  }
  const familyLines = ([4, 6] as const).filter((f) => machine.some((m) => m.family === f) && !listed.some((a) => isIP(a) === f)).map(MISSING_FAMILY)

  const now = o.base.now ?? Date.now
  const blocklist = () => readMindConfig(o.dir).config.blocklist
  // The hosts the reader found paused: kept in the process, merged into the tick's `mind.pausedHosts` so they are saved.
  let readerPauses: Record<string, string> = {}
  const pauses = () => Object.fromEntries(Object.entries(readerPauses).filter(([, until]) => Date.parse(until) > now()))
  const pageReader: FullPageReader = {
    async readFull(url) {
      // Only while v5 is on: a world switched off without a restart reads nothing more on the open web.
      if (!v5OnIn(o.dir)) return { ok: false, error: 'could not read: the open web is off' }
      // The same pauses as wander: the tick's (on disk) and the reader's own.
      const fetcher = createFetcher({ ...o.base, open: { blocklist: blocklist(), selfAddresses: addresses }, paused: laterPauses(pausedOnDisk(o.dir), pauses()) })
      try {
        const got = await readFullText(fetcher, url)
        return { ok: true, text: got.text, finalUrl: got.url }
      } catch (error) {
        return { ok: false, error: plainFailure(error) }
      } finally {
        readerPauses = laterPauses(pauses(), fetcher.pausedHosts())
      }
    },
  }
  const llm = o.llm
  // The blocklist sent with a search is the world's at the time of the call, as the tick's own check uses.
  const search: SearchSource | undefined = llm ? (query) => createSearchSource({ llm, blocklist: blocklist() })(query) : undefined
  return {
    deps: { openWeb: { selfAddresses: addresses, pauses }, pageReader, ...(search ? { search } : {}) },
    warnings: [...(search ? [] : [NO_MODEL_SEARCH]), ...(noList ? [NO_LIST_RUN] : familyLines)],
    v5AtStart: true,
  }
}

/** The open web's lines for `/health`, while the world has `v5.on` now. */
export function serverWebHealth(dir: string, web: ServerWeb): string[] {
  if (!v5OnIn(dir)) return []
  return web.v5AtStart ? web.warnings : [V5_AFTER_START]
}

export const LOOKUP_FAILED = 'the open web cannot look up names: the lookup of a public name failed when the server started, so no page can be read until that is fixed and the server restarts'

/**
 * One lookup of a public name when the server starts, only when the open web is on. The engine asks the machine's DNS servers
 * directly, and a machine whose only DNS server is a local stub answers nothing: a whole real run on 15 December 2026 read no page
 * that way. A failure never stops the server; it adds one line for the log and `/health`.
 */
export async function checkLookup(web: ServerWeb, resolver: Resolver = systemResolver): Promise<void> {
  if (!('openWeb' in web.deps)) return
  try {
    await resolver('example.com')
  } catch {
    web.warnings.push(LOOKUP_FAILED)
  }
}

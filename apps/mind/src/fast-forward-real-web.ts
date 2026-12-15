import type { LlmClient } from './llm.ts'
import type { FullPageReader } from './proposals/reader.ts'
import { addressKeys, dnsResolver, systemResolver, type Resolver } from './web/address.ts'
import { normalHost } from './web/blocklist.ts'
import type { FetcherOptions } from './web/fetch.ts'
import type { SearchSource } from './web/search.ts'
import { BAD_ADDRESS, NO_ADDRESSES, NO_LIST_RUN, NOT_PUBLIC, serverWeb, type Interfaces, type OpenWebDep } from './web/server-web.ts'

/**
 * The v5 web of a fast-forward on the real web (lane H, 15 December 2026): the same seams the server has (`serverWeb`), so Merge can
 * search and a proposal's facts can be checked. Before this a real run of a v5 world had neither: a 3-day run for $1 made 0 searches
 * and checked nothing.
 *
 * - The open web for wander, with the blocklist and the address check, each request pinned to the address the check approved.
 * - The search: the model's web search call, as the server builds it. The run counts it under its cap (`cappedModel.search`).
 * - The fact check's full-page reader, the server's own.
 * - The run's machine is a developer's, not the server: its public addresses come from `publicAddresses` (the CLI's
 *   `--public-addresses`, or `FORKLING_PUBLIC_ADDRESSES`). With none given the check refuses private ranges and the machine's own
 *   public interface addresses, and the summary says so. A list with a bad entry stops the run, as it closes the web on the server.
 * - With no search source the run stops here, before any model call, unless `requireSearch` is false.
 */
export interface RealV5Options {
  /** This machine's public addresses, comma-separated, as `FORKLING_PUBLIC_ADDRESSES` holds them. Absent or empty: none given. */
  publicAddresses?: string
  /** A run without a search source goes on all the same when this is false (default true: it stops before the first model call). */
  requireSearch?: boolean
  /** DNS servers to ask in place of the machine's own (`--dns`), for a machine whose own resolver does not answer plain queries. */
  dns?: readonly string[]
  /** Tests only: the search source in place of the model's web search call. */
  search?: SearchSource
  /** Tests only: a fake resolver, a fetch that is not pinned, and a web state of the test's own. Never set for a run on the real web. */
  web?: Pick<FetcherOptions, 'resolver' | 'unpinnedForTests' | 'shared'>
  /** Tests only: the machine's network interfaces. */
  interfaces?: Interfaces
}

export interface RealV5Web {
  /** The fetcher options of the run: the given ones with the watched resolver and the request watcher. */
  web: Omit<FetcherOptions, 'paused' | 'open'>
  openWeb: OpenWebDep
  pageReader: FullPageReader
  /** Absent only when `requireSearch` is false and the model client cannot search. */
  search?: SearchSource
  /** One plain line for the log and the summary: what is available and which addresses are refused. Never an address. */
  line: string
  /** Whether an address is one of this machine's own that the check refuses. */
  isSelf: (address: string) => boolean
}

const hostOf = (url: string): string => {
  try {
    return normalHost(new URL(url).hostname)
  } catch {
    return ''
  }
}

export const NO_SEARCH_STOP =
  'a real run of a v5 world has no search source (this model client cannot search), so Merge could not search and no proposal could be fact checked. Stopped before any model call; nothing was spent. Pass --without-search to run all the same'

export function realV5Web(o: {
  dir: string
  llm: LlmClient
  /** The run's fetcher options (its fetch and its sleep). */
  base: Omit<FetcherOptions, 'paused' | 'open'>
  options: RealV5Options
  /** Called for every request the open fetcher makes, with the addresses its name resolved to. */
  seen: (request: { url: string; addresses: string[] }) => void
}): RealV5Web {
  // What each name last resolved to, so a request can be judged by every address of its name, not only the one it was pinned to.
  const inner = o.options.web?.resolver ?? (o.options.dns && o.options.dns.length > 0 ? dnsResolver(o.options.dns) : systemResolver)
  const resolved = new Map<string, string[]>()
  const resolver: Resolver = async (host) => {
    const addresses = await inner(host)
    resolved.set(normalHost(host), [...addresses])
    return addresses
  }
  const web: Omit<FetcherOptions, 'paused' | 'open'> = {
    ...o.base,
    ...o.options.web,
    resolver,
    onOpenRequest: (url, address) => o.seen({ url, addresses: resolved.get(hostOf(url)) ?? [address] }),
  }
  const given = (o.options.publicAddresses ?? '').trim()
  const built = serverWeb({ dir: o.dir, env: { FORKLING_PUBLIC_ADDRESSES: given }, llm: o.llm, base: web, withoutList: true, ...(o.options.interfaces ? { interfaces: o.options.interfaces } : {}) })
  const { openWeb, pageReader } = built.deps
  if (!openWeb || !pageReader) {
    const why = built.warnings.find((w) => w === BAD_ADDRESS || w === NOT_PUBLIC || w === NO_ADDRESSES) ?? built.warnings[0] ?? 'the world does not have v5 on'
    throw new Error(
      `a real run of a v5 world cannot open the web: ${why.replace('FORKLING_PUBLIC_ADDRESSES', '--public-addresses (or FORKLING_PUBLIC_ADDRESSES)')}. Give this machine's public IPv4 and IPv6 addresses, comma-separated, or leave both out to refuse private ranges only. Stopped before any model call; nothing was spent`,
    )
  }
  // The model's web search call, as the server builds it; a client that cannot search gives none.
  const search = o.options.search ?? (o.llm.search ? built.deps.search : undefined)
  if (!search && o.options.requireSearch !== false) throw new Error(NO_SEARCH_STOP)
  const self = new Set((openWeb.selfAddresses ?? []).flatMap(addressKeys))
  const refused = given === '' ? NO_LIST_RUN : `private ranges and this machine's own public addresses (${openWeb.selfAddresses?.length ?? 0}, given or on its interfaces) are refused`
  return {
    web,
    openWeb,
    pageReader,
    ...(search ? { search } : {}),
    line: `the real web under v5: search is ${search ? 'available' : 'NOT available'}, the fact check's page reader is available; ${refused}`,
    isSelf: (address) => addressKeys(address).some((k) => self.has(k)),
  }
}

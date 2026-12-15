import { checkHost, systemResolver, type CheckedAddress, type Resolver } from './address.ts'
import { hostRule, isAllowed, USER_AGENT, type HostRule, type ReadVerb } from './allowlist.ts'
import { normalHost, openUrlProblem, stripTracking } from './blocklist.ts'
import { pinnedFetch } from './pinned.ts'
import { parsedAllows, parsedAllowsOpen, parseRobots, type ParsedRobots } from './robots.ts'

/** The most one response may be, in bytes (spec 6.2). */
export const MAX_BYTES = 2 * 1024 * 1024
export const TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 5
const PAUSE_MS = 24 * 3_600_000
/** How long a host's robots.txt is kept before it is read again. */
const ROBOTS_MS = 24 * 3_600_000
/** The gap between two requests to a host with no rule of its own (spec v5 2.1 item 4). */
export const DEFAULT_GAP_MS = 5_000
/** The most hosts kept paused (decided 7.9). */
export const MAX_PAUSED_HOSTS = 200
/** The most hosts whose robots.txt is kept in the shared state. */
const MAX_ROBOTS = 500
/** The most hosts the shared gap table keeps. */
const MAX_GAP_HOSTS = 1000

export type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>

/** `address`: the host is written as an address, does not resolve, or resolves to an address that is not public. `login`: the page needs a login. Both only on the open web. */
export type WebErrorCode = 'not-allowed' | 'redirect-not-allowed' | 'too-many-redirects' | 'paused' | 'timeout' | 'network' | 'too-big' | 'http' | 'robots' | 'address' | 'login' | 'empty' | 'not-a-page'

export class WebError extends Error {
  readonly code: WebErrorCode
  readonly status: number | undefined
  // Plain fields, not parameter properties: Node runs this file by stripping types, and that syntax cannot be stripped.
  constructor(code: WebErrorCode, message: string, status?: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

/** One request or refusal, for the tick log and for checking that nothing went outside the list. */
export interface FetchLine {
  at: string
  url: string
  host: string
  /**
   * `ok`, `redirect`, `not-allowed`, `paused`, `timeout`, `network`, `too-big`, `http-<status>`, `robots-disallowed` (the
   * host's robots.txt says no), `robots-unreachable` (its robots.txt could not be read) or `robots-too-big` (it is over a cap, so the host is not read).
   */
  outcome: string
}

export interface FetcherOptions {
  /** Who is reading (default `wander`): a host is only fetched for a verb it allows, at every step of a redirect too. */
  verb?: ReadVerb
  /**
   * The fetch used for hosts on the allowlist. On the open web a request is always pinned to the address the check approved,
   * and this is not used, unless `unpinnedForTests` is set.
   */
  fetchImpl?: FetchImpl
  /**
   * On the open web, call `fetchImpl` after the address check instead of the pinned connection. Only for a web that is not the real
   * one: a test's fake fetch, and the fast-forward on a recorded web (`recordedOpenWeb`), whose checked address is a fake one too.
   * Never set where the real web is read: the server's fetcher is always pinned.
   */
  unpinnedForTests?: true
  /**
   * Told of every request on the open web just before it is made, after the blocklist, the address check and robots.txt let it
   * through: its address and the IP address the connection is pinned to. It only watches (the fast-forward judges a run on the real
   * web from it); what it returns or throws changes nothing.
   */
  onOpenRequest?: (url: string, address: string) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Hosts an earlier tick paused, with the time each pause ends. */
  paused?: Record<string, string>
  /**
   * An `Authorization` header for a host, such as a token that lifts GitHub's limit from 60 requests an hour. It goes to
   * that host only: a redirect to another host is a new request with the headers of that host. Never sent on the open web.
   */
  authorization?: Record<string, string>
  /**
   * Hosts a source trial may read that are not on the allowlist (spec 6.5), each with its own gap. Only the trial CLI passes
   * these (`TRIAL_HOSTS` in `trial-plans.ts`); the mind never does, so for it the allowlist stays the whole list.
   */
  trialHosts?: readonly HostRule[]
  /**
   * The open web (spec v5 2.1), set only when `mind/config.json` has `v5.on`. With it, any https URL that passes the blocklist
   * and the credential rule may be read, every hop passes the address check and is pinned to the checked address, robots.txt
   * also obeys Claude's agents, and the gaps and robots.txt are kept in the process-wide `shared` state. Without it, the
   * allowlist is the whole list, exactly as before v5.
   */
  open?: OpenWeb
  /** The resolver for the address check (the system's by default). Tests and the fast-forward inject one. */
  resolver?: Resolver
  /** The gaps and robots.txt shared by every open fetcher in the process; `PROCESS_WEB_STATE` by default. Tests pass their own. */
  shared?: SharedWebState
}

export interface OpenWeb {
  /** Roman's hosts from `mind/config.json`, on top of the base list. */
  blocklist?: readonly string[]
  /** The server's own public addresses (`publicAddressesFromEnv`), refused like private ones. */
  selfAddresses?: readonly string[]
}

/** What open fetchers share in one process: each host's last request (so the gap holds across fetchers and ticks) and its robots.txt. */
export interface SharedWebState {
  lastAt: Map<string, number>
  /** Each host's robots.txt, parsed once when it is read (only the groups that matter, capped). */
  robots: Map<string, { parsed: ParsedRobots; at: number }>
  reading: Map<string, Promise<ParsedRobots | null>>
}

export function createSharedWebState(): SharedWebState {
  return { lastAt: new Map(), robots: new Map(), reading: new Map() }
}

/** The one shared state of this process (decided 7.6 and 7.9: the robots cache outlives a tick, one gap table per host). */
export const PROCESS_WEB_STATE: SharedWebState = createSharedWebState()

/** A path that is a login page, for a redirect that sends a reader to sign in. */
const LOGIN_PATH = /(^|\/)(login|log-in|signin|sign-in|sign_in|signup|sign-up|auth|sso|oauth|session|sessions|accounts?\/login)(\/|$|\.)/i

export function isLoginRedirect(location: string): boolean {
  try {
    return LOGIN_PATH.test(new URL(location, 'https://x.invalid/').pathname)
  } catch {
    return false
  }
}

export interface Got {
  bytes: Uint8Array
  contentType: string
  /** Where the answer came from after any redirects. */
  url: string
}

export interface Fetcher {
  text(url: string, options?: { accept?: string }): Promise<string>
  json(url: string): Promise<unknown>
  bytes(url: string, options?: { accept?: string }): Promise<Got>
  /** Hosts paused right now, with when each pause ends. */
  pausedHosts(): Record<string, string>
  readonly log: FetchLine[]
  /** The open web's options when this fetcher reads it (v5), so a reader knows which rule a link must pass. */
  readonly open?: OpenWeb
}

/**
 * A failed read in plain words, for the step's result and the trail (spec v5 2.1 item 5b): "could not read: 403". Anything
 * that is not a `WebError` is "could not read" with its message.
 */
export function plainFailure(error: unknown): string {
  // Any other error's message could carry anything (a path, a host's words), and this line goes into the public repo.
  if (!(error instanceof WebError)) return 'could not read: the page could not be read'
  switch (error.code) {
    case 'http':
      return `could not read: ${error.status ?? 'an error'}`
    case 'login':
      return 'could not read: needs a login'
    case 'empty':
      return 'could not read: the page came back empty'
    case 'not-a-page':
      return 'could not read: not a page of text'
    case 'not-allowed':
    case 'redirect-not-allowed':
      return 'could not read: the address may not be read'
    case 'address':
      return 'could not read: the address is not a public one'
    case 'robots': {
      // A robots file over a cap is told as it is, with its host: the site did not ask, its file was too big to read safely.
      const tooBig = /^the robots file of (\S+) is too big to read safely/.exec(error.message)
      if (tooBig) return `could not read: the robots file of ${tooBig[1]} is too big to read safely`
      // Nor did it ask when its robots file could not be fetched at all: that is told as it is too.
      const unfetched = /^the robots\.txt of (\S+) could not be read/.exec(error.message)
      return unfetched ? `could not read: the robots file of ${unfetched[1]} could not be fetched` : 'could not read: the site asks readers like me not to'
    }
    case 'paused':
      return 'could not read: the site asked me to wait'
    case 'timeout':
      return 'could not read: it took too long'
    case 'too-big':
      return 'could not read: the page is too big'
    case 'too-many-redirects':
      return 'could not read: too many redirects'
    default:
      return 'could not read: the site did not answer'
  }
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** A redirect to follow, thrown by one hop to the loop of hops. */
class Redirect extends Error {
  readonly to: string
  constructor(to: string) {
    super(`redirect to ${to}`)
    this.to = to
  }
}

export async function readCapped(res: Response, url: string): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BYTES) throw new WebError('too-big', `${url} is over 2 MB`)
  if (!res.body) return new Uint8Array(await res.arrayBuffer())
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_BYTES) {
      await reader.cancel()
      throw new WebError('too-big', `${url} is over 2 MB`)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/**
 * The only way the mind reads the web. Read-only GETs, allowed hosts only, redirects followed one by one and only to allowed
 * hosts, a 10 second timeout, a 2 MB cap, each host's own rate, and a 24 hour pause for a host that answers 429 or 403 with
 * no retry. Before the first request to a host it reads the host's robots.txt (kept for 24 hours, the same User-Agent, the
 * host's gap) and refuses a path it disallows. A host with no robots.txt (404) sets no rules; one whose robots.txt could not
 * be read is not read, as in the source trials (`mayReadHost`), and is asked again next time. Every request and every
 * refusal goes in `log`.
 */
export function createFetcher(options: FetcherOptions = {}): Fetcher {
  const fetchImpl: FetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const pausedUntil = new Map<string, number>(Object.entries(options.paused ?? {}).map(([host, iso]) => [host, Date.parse(iso)]))
  const open = options.open
  const shared = open ? (options.shared ?? PROCESS_WEB_STATE) : createSharedWebState()
  const lastAt = shared.lastAt
  const log: FetchLine[] = []
  /** The trial rule for a URL: https, no port, no login, and a host the trial CLI passed. */
  const trialRule = (url: string): HostRule | undefined => {
    if (!options.trialHosts) return undefined
    try {
      const u = new URL(url)
      if (u.protocol !== 'https:' || u.port !== '' || u.username !== '' || u.password !== '') return undefined
      return options.trialHosts.find((r) => r.host === u.hostname)
    } catch {
      return undefined
    }
  }
  /** Each host's robots.txt (`''` for none) and when it was read. */
  const robots = shared.robots
  const reading = shared.reading
  /** A robots.txt status that means "no rules": 404, and on the open web also 410 (decided 7.6). */
  const noRobots = (status: number | undefined) => status === 404 || (open !== undefined && status === 410)
  /** Stores a host's parsed robots.txt as the newest, keeping at most `MAX_ROBOTS` hosts (the oldest go). */
  const storeRobots = (host: string, parsed: ParsedRobots) => {
    robots.delete(host)
    robots.set(host, { parsed, at: now() })
    while (robots.size > MAX_ROBOTS) robots.delete(robots.keys().next().value!)
  }
  const keepRobots = (host: string, txt: string) => storeRobots(host, parseRobots(txt))

  const note = (url: string, outcome: string) => log.push({ at: new Date(now()).toISOString(), url, host: hostOf(url), outcome })

  function pausedNow(host: string): boolean {
    const until = pausedUntil.get(host)
    if (until === undefined) return false
    if (until <= now()) {
      pausedUntil.delete(host)
      return false
    }
    return true
  }

  const isRobotsTxt = (url: string): boolean => {
    try {
      return new URL(url).pathname === '/robots.txt'
    } catch {
      return false
    }
  }

  /** The host's robots.txt, parsed (no rules when it has none), or null when it could not be read. */
  function robotsOf(host: string): Promise<ParsedRobots | null> {
    const kept = robots.get(host)
    if (kept && now() - kept.at < ROBOTS_MS) return Promise.resolve(kept.parsed)
    let pending = reading.get(host)
    if (!pending) {
      pending = get(`https://${host}/robots.txt`, 'text/plain')
        .then(() => robots.get(host)?.parsed ?? null)
        .catch((error): ParsedRobots | null => {
          if (error instanceof WebError && noRobots(error.status)) return parseRobots('')
          return error instanceof WebError && error.code === 'too-big' ? { overflow: true } : null
        })
        .finally(() => reading.delete(host))
      reading.set(host, pending)
    }
    return pending
  }

  async function get(start: string, accept: string): Promise<{ bytes: Uint8Array; res: Response; url: string }> {
    // A robots.txt asked for (by robotsOf, or by a trial) is fetched plainly and kept for its host.
    const robotsHost = isRobotsTxt(start) ? hostOf(start) : null
    try {
      const got = await hops(start, accept)
      if (robotsHost) keepRobots(robotsHost, new TextDecoder().decode(got.bytes))
      return got
    } catch (error) {
      if (robotsHost && error instanceof WebError && noRobots(error.status)) keepRobots(robotsHost, '')
      // A robots.txt over the 2 MB body cap is never parsed, cut or whole: it is over a cap, so the host is not read.
      if (robotsHost && error instanceof WebError && error.code === 'too-big') storeRobots(robotsHost, { overflow: true })
      throw error
    }
  }

  /** On the open web: the host without a trailing dot, and at the start no tracking parameters. */
  const tidy = (url: string, first: boolean): string => {
    try {
      const u = new URL(first ? stripTracking(url) : url)
      const host = normalHost(u.hostname)
      if (host !== u.hostname && host) u.hostname = host
      return u.toString()
    } catch {
      return url
    }
  }

  async function hops(start: string, accept: string): Promise<{ bytes: Uint8Array; res: Response; url: string }> {
    let url = open ? tidy(start, true) : start
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (open && hop > 0) url = tidy(url, false)
      const host = hostOf(url)
      if (open) {
        const problem = openUrlProblem(url, open.blocklist)
        if (problem) {
          note(url, 'not-allowed')
          throw new WebError(hop === 0 ? 'not-allowed' : 'redirect-not-allowed', `${url} may not be read: ${problem}`)
        }
      } else if (!isAllowed(url, options.verb) && !trialRule(url)) {
        note(url, 'not-allowed')
        throw new WebError(hop === 0 ? 'not-allowed' : 'redirect-not-allowed', `${url} is not on the allowlist`)
      }
      if (pausedNow(host)) {
        note(url, 'paused')
        throw new WebError('paused', `${host} is paused until ${new Date(pausedUntil.get(host)!).toISOString()}`)
      }
      // The address check, before every request: robots.txt, pictures and each redirect hop pass through here too. It comes before
      // robots.txt, so a refused host says why plainly, and the robots.txt request checks its own hop again.
      let pin: CheckedAddress | null = null
      if (open) {
        const checked = await checkHost(host, options.resolver ?? systemResolver, open.selfAddresses)
        if (!checked.ok) {
          note(url, 'address')
          throw new WebError('address', `could not read ${url}: ${checked.reason}`)
        }
        pin = checked.address
      }
      if (!isRobotsTxt(url)) {
        const parsed = await robotsOf(host)
        if (parsed === null) {
          note(url, 'robots-unreachable')
          throw new WebError('robots', `the robots.txt of ${host} could not be read, so ${url} is not read`)
        }
        if (parsed.overflow) {
          note(url, 'robots-too-big')
          throw new WebError('robots', `the robots file of ${host} is too big to read safely, so ${url} is not read`)
        }
        const u = new URL(url)
        if (!(open ? parsedAllowsOpen : parsedAllows)(parsed, `${u.pathname}${u.search}`)) {
          note(url, 'robots-disallowed')
          throw new WebError('robots', `the robots.txt of ${host} does not allow ${u.pathname}`)
        }
        if (pausedNow(host)) {
          note(url, 'paused')
          throw new WebError('paused', `${host} is paused until ${new Date(pausedUntil.get(host)!).toISOString()}`)
        }
      }
      const wait = (lastAt.get(host) ?? -Infinity) + ((trialRule(url) ?? hostRule(host))?.gapMs ?? DEFAULT_GAP_MS) - now()
      if (wait > 0) await sleep(wait)
      lastAt.delete(host)
      lastAt.set(host, now())
      // The gap table keeps the hosts asked most lately; one not asked for 1,000 hosts has long passed its gap.
      while (lastAt.size > MAX_GAP_HOSTS) lastAt.delete(lastAt.keys().next().value!)

      // Pinned to the checked address, always: any fetchImpl (a wrapper around real fetch too) is not used on the open web.
      // Only a fake or recorded web that says so (`unpinnedForTests`) gets its own fetch here, called after the check passed.
      const pinned = pin && options.unpinnedForTests !== true ? pinnedFetch(pin) : null
      if (pin && options.onOpenRequest) {
        try {
          options.onOpenRequest(url, pin.address)
        } catch {
          // A watcher never stops a read.
        }
      }
      try {
        return await oneHop(url, host, accept, pinned ? pinned.fetch : fetchImpl)
      } catch (error) {
        if (error instanceof Redirect) {
          url = error.to
          continue
        }
        throw error
      } finally {
        await pinned?.close()
      }
    }
    throw new WebError('too-many-redirects', `${start} redirected more than ${MAX_REDIRECTS} times`)
  }

  /** One request and its answer: the bytes, or a `Redirect` to follow, or a `WebError`. */
  async function oneHop(url: string, host: string, accept: string, doFetch: FetchImpl): Promise<{ bytes: Uint8Array; res: Response; url: string }> {
    let res: Response
    try {
      res = await doFetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': USER_AGENT, Accept: accept, ...(!open && options.authorization?.[host] ? { Authorization: options.authorization[host] } : {}) } })
    } catch (error) {
      const name = (error as Error)?.name
      const timedOut = name === 'TimeoutError' || name === 'AbortError'
      note(url, timedOut ? 'timeout' : 'network')
      throw new WebError(timedOut ? 'timeout' : 'network', `${url}: ${timedOut ? 'timed out' : (error as Error).message}`)
    }

    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const location = res.headers.get('location')!
      if (open && isLoginRedirect(location)) {
        note(url, 'login')
        throw new WebError('login', `could not read ${url}: needs a login`)
      }
      note(url, 'redirect')
      let to: string
      try {
        to = new URL(location, url).toString()
      } catch {
        throw new WebError('redirect-not-allowed', `${url} redirected to something that is not a URL`)
      }
      throw new Redirect(to)
    }
    if (res.status === 429 || res.status === 403) pause(host)
    if (open && res.status === 401) {
      note(url, 'login')
      throw new WebError('login', `could not read ${url}: needs a login`, 401)
    }
    if (!res.ok) {
      note(url, `http-${res.status}`)
      throw new WebError('http', `${res.status} from ${host}`, res.status)
    }
    try {
      const bytes = await readCapped(res, url)
      note(url, 'ok')
      return { bytes, res, url }
    } catch (error) {
      // The 10 seconds can run out while the body is read: that is a timeout too, said the same way.
      const name = (error as Error)?.name
      const failure =
        error instanceof WebError
          ? error
          : name === 'TimeoutError' || name === 'AbortError'
            ? new WebError('timeout', `${url}: timed out`)
            : new WebError('network', `${url}: ${(error as Error)?.message ?? String(error)}`)
      note(url, failure.code)
      throw failure
    }
  }

  /** Pauses a host for a day, keeping at most `MAX_PAUSED_HOSTS` (the pauses that end first go). */
  function pause(host: string): void {
    pausedUntil.set(host, now() + PAUSE_MS)
    if (pausedUntil.size > MAX_PAUSED_HOSTS) {
      const oldest = [...pausedUntil].sort((a, b) => a[1] - b[1]).slice(0, pausedUntil.size - MAX_PAUSED_HOSTS)
      for (const [h] of oldest) pausedUntil.delete(h)
    }
  }

  return {
    log,
    ...(open ? { open } : {}),
    pausedHosts: () =>
      Object.fromEntries(
        [...pausedUntil]
          .filter(([host]) => pausedNow(host))
          .sort((a, b) => b[1] - a[1])
          .slice(0, MAX_PAUSED_HOSTS)
          .map(([host, until]) => [host, new Date(until).toISOString()]),
      ),
    async text(url, o = {}) {
      return new TextDecoder().decode((await get(url, o.accept ?? '*/*')).bytes)
    },
    async json(url) {
      return JSON.parse(new TextDecoder().decode((await get(url, 'application/json')).bytes))
    },
    async bytes(url, o = {}) {
      const got = await get(url, o.accept ?? '*/*')
      return { bytes: got.bytes, contentType: got.res.headers.get('content-type') ?? '', url: got.url }
    },
  }
}

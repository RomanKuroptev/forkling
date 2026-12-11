import type { Fetcher } from './fetch.ts'
import { WebError } from './fetch.ts'

/** The name robots.txt rules are matched against: the product token of the User-Agent. */
const AGENT = 'forkling'

interface Rule {
  allow: boolean
  pattern: string
}

/**
 * A rule's pattern as a test: `*` matches anything, a trailing `$` ends the path, the rest is a prefix. Matched without a
 * regular expression, in linear passes: the first piece is a prefix, each later piece is found in turn (the leftmost place
 * is always right for `*`), and with `$` the last piece must end the path. A hostile rule with many `*` cannot stall it.
 */
export function matches(pattern: string, path: string): boolean {
  if (pattern === '') return false
  const end = pattern.endsWith('$')
  const pieces = (end ? pattern.slice(0, -1) : pattern).split('*')
  const first = pieces[0]!
  if (!path.startsWith(first)) return false
  if (pieces.length === 1) return !end || path.length === first.length
  let at = first.length
  const last = pieces.length - 1
  for (let i = 1; i < last; i++) {
    const piece = pieces[i]!
    if (piece === '') continue
    const found = path.indexOf(piece, at)
    if (found < 0) return false
    at = found + piece.length
  }
  const tail = pieces[last]!
  if (end) return path.length - tail.length >= at && path.endsWith(tail)
  return tail === '' || path.indexOf(tail, at) >= 0
}

/**
 * The AI agents whose groups Merge also obeys on the open web (decided 7.6, Roman): its reading ends up in Claude, so a site
 * that keeps Claude's agents out keeps Merge out too.
 */
export const AI_AGENTS: readonly string[] = ['claude-user', 'claudebot', 'anthropic-ai']

interface Group {
  agents: string[]
  rules: Rule[]
}

/** Line ends of a robots.txt (RFC 9309): CRLF, CR alone and LF. Nothing else ends a line. */
const LINE_END = /\r\n|[\r\n]/

/**
 * A path or a rule in one form for comparing (RFC 9309 2.2.2): `%xx` of an unreserved character is that character, any other
 * `%xx` is upper case, and characters beyond ASCII are percent-encoded as UTF-8. `/%7Ea` and `/~a` compare equal.
 */
export function normalPath(s: string): string {
  const decoded = s.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => {
    const c = String.fromCharCode(parseInt(hex, 16))
    return /[A-Za-z0-9\-._~]/.test(c) ? c : `%${hex.toUpperCase()}`
  })
  // Pieces joined once: a string built with `+=` a character at a time is kept as a long rope until it is first read.
  const out: string[] = []
  for (const ch of decoded) {
    if (ch.charCodeAt(0) < 0x80) out.push(ch)
    else {
      try {
        out.push(encodeURIComponent(ch))
      } catch {
        // A lone surrogate cannot be encoded; it can match nothing real, so it is kept as it is.
        out.push(ch)
      }
    }
  }
  return out.join('')
}

/** The longest rule pattern, after normalising: 2 KiB. A longer one, Allow or Disallow, makes the robots.txt too big. */
export const MAX_PATTERN_CHARS = 2 * 1024
/** The most rules kept for one host, over the groups that matter. Wikipedia's `*` group, the largest recorded, has a few hundred. */
export const MAX_RULES = 5_000
/** The most pattern characters kept for one host. */
export const MAX_RULE_CHARS = 128 * 1024
/** The most groups kept for one host (only groups that name `forkling`, `*` or one of `AI_AGENTS` are kept). */
export const MAX_GROUPS = 100
/** The longest piece of a pattern after a `*`. */
export const MAX_STAR_PIECE_CHARS = 250
/** The most rules with a `*` kept for one host: each searches the whole path, so they are the slow ones. Real files have few. */
export const MAX_STAR_RULES = 500

/**
 * A robots.txt parsed once, as it is kept per host: only the groups that can matter (`forkling`, `*` and `AI_AGENTS`), each
 * agent once, patterns normalised. `overflow` when it is over a cap: then nothing of it is kept and no path of the host is read.
 */
export type ParsedRobots = { overflow: false; groups: readonly Group[] } | { overflow: true }

/**
 * The robots.txt read: at most 500 KiB, lines without a regular expression, only the wanted groups kept. Over any cap (a
 * pattern over 2 KiB, more than `MAX_RULES` rules, `MAX_RULE_CHARS` pattern characters or `MAX_GROUPS` groups kept) it is
 * `overflow`: approximating would risk reading a path the file forbids, so the host is not read at all.
 */
export function parseRobots(robots: string): ParsedRobots {
  const wanted = new Set([AGENT, '*', ...AI_AGENTS])
  const OVER = { overflow: true } as const
  const groups: Group[] = []
  // The group being read: its wanted agents (each once), and whether it is kept.
  let current: Group | null = null
  let kept = false
  let last: 'agent' | 'rule' | null = null
  let rules = 0
  let chars = 0
  let starRules = 0
  // Over 500 KiB is over a cap like any other: never cut, since a cut could split a rule or lose one at the end.
  if (robots.length > MAX_ROBOTS_CHARS) return OVER
  for (const raw of robots.split(LINE_END)) {
    const hash = raw.indexOf('#')
    const line = hash >= 0 ? raw.slice(0, hash) : raw
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (key === 'user-agent') {
      if (last !== 'agent' || current === null) {
        current = { agents: [], rules: [] }
        kept = false
      }
      last = 'agent'
      const agent = value.toLowerCase()
      if (!wanted.has(agent) || current.agents.includes(agent)) continue
      current.agents.push(agent)
      if (!kept) {
        if (groups.length >= MAX_GROUPS) return OVER
        groups.push(current)
        kept = true
      }
    } else if ((key === 'allow' || key === 'disallow') && current !== null) {
      last = 'rule'
      if (!kept) continue
      // Normalising can make a pattern shorter (`%7E` is `~`) by at most three times: a raw one longer than that is over already.
      if (value.length > MAX_PATTERN_CHARS * 3) return OVER
      const pattern = normalPath(value)
      if (pattern.length > MAX_PATTERN_CHARS) return OVER
      // A long piece after a `*` is searched for in every path checked: over 250 characters, the check could get slow.
      const pieces = pattern.split('*')
      if (pieces.some((piece, i) => i > 0 && piece.length > MAX_STAR_PIECE_CHARS)) return OVER
      if (pieces.length > 1 && ++starRules > MAX_STAR_RULES) return OVER
      rules++
      chars += pattern.length
      if (rules > MAX_RULES || chars > MAX_RULE_CHARS) return OVER
      current.rules.push({ allow: key === 'allow', pattern })
    }
  }
  return { overflow: false, groups }
}

/** The rules of the group that names this project, or else the general `*` group. */
function rulesFor(groups: readonly Group[]): Rule[] {
  // Only a group that names `forkling` exactly (any case) is Merge's own; an empty or partial name is not.
  const named = groups.filter((g) => g.agents.includes(AGENT))
  const chosen = named.length > 0 ? named : groups.filter((g) => g.agents.includes('*'))
  return chosen.flatMap((g) => g.rules)
}

/** The longest matching rule wins, and Allow wins a tie. No matching rule allows. */
function decide(rules: readonly Rule[], rawPath: string): boolean {
  const path = normalPath(rawPath)
  let best: Rule | null = null
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue
    if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule
  }
  return best ? best.allow : true
}

/** The most of a robots.txt that is read: 500 KiB. */
export const MAX_ROBOTS_CHARS = 500 * 1024

/** A parsed robots.txt written again in the same format (the wanted groups only), for tests and reading by eye. */
export function slimRobots(robots: string): string {
  const parsed = parseRobots(robots)
  if (parsed.overflow) return 'User-agent: *\nDisallow: /'
  return parsed.groups
    // A group with no rules gets an empty `Allow:` (it matches nothing), so the next group's names are not read as its own.
    .map((g) => [...g.agents.map((a) => `User-agent: ${a}`), ...(g.rules.length > 0 ? g.rules : [{ allow: true, pattern: '' }]).map((r) => `${r.allow ? 'Allow' : 'Disallow'}: ${r.pattern}`)].join('\n'))
    .join('\n\n')
}

/** Whether a parsed robots.txt lets this project fetch the path: the group that names `forkling`, or else the `*` group. Never when it overflowed. */
export function parsedAllows(parsed: ParsedRobots, path: string): boolean {
  if (parsed.overflow) return false
  return decide(rulesFor(parsed.groups), path)
}

/**
 * On the open web (decided 7.6): the path must be allowed for this project (as `parsedAllows`), and also by every group that
 * names one of `AI_AGENTS` exactly. An agent with no group of its own adds nothing beyond the `*` group already applied.
 */
export function parsedAllowsOpen(parsed: ParsedRobots, path: string): boolean {
  if (parsed.overflow || !parsedAllows(parsed, path)) return false
  return AI_AGENTS.every((agent) => {
    const named = parsed.groups.filter((g) => g.agents.includes(agent))
    return named.length === 0 || decide(named.flatMap((g) => g.rules), path)
  })
}

/** Whether robots.txt (as text) lets this project fetch the path. Parses it each time: the fetcher keeps it parsed instead. */
export function robotsAllows(robots: string, path: string): boolean {
  return parsedAllows(parseRobots(robots), path)
}

/** `parsedAllowsOpen` on robots.txt as text. */
export function robotsAllowsOpen(robots: string, path: string): boolean {
  return parsedAllowsOpen(parseRobots(robots), path)
}

export interface RobotsResult {
  /** `missing`: the host has no robots.txt, so it sets no rules. `unreachable`: it could not be read, so nobody knows. */
  status: 'allowed' | 'disallowed' | 'missing' | 'unreachable'
  detail: string
}

/**
 * Whether a trial may go on and read the host. A host whose robots.txt disallows the engine's paths, or whose robots.txt
 * could not be read, is not read at all. Only Roman overrides that (for an API a site documents for bots).
 */
export function mayReadHost(robots: RobotsResult, override = false): boolean {
  return override || robots.status === 'allowed' || robots.status === 'missing'
}

/** Reads a host's robots.txt (through the same fetcher as everything else) and checks the paths the engine uses. */
export async function checkRobots(f: Pick<Fetcher, 'text'>, host: string, paths: readonly string[]): Promise<RobotsResult> {
  let txt: string
  try {
    txt = await f.text(`https://${host}/robots.txt`)
  } catch (error) {
    if (error instanceof WebError && error.code === 'http' && error.status === 404) return { status: 'missing', detail: `${host} has no robots.txt` }
    return { status: 'unreachable', detail: `robots.txt could not be read: ${(error as Error).message}` }
  }
  if (parseRobots(txt).overflow) return { status: 'disallowed', detail: `the robots.txt of ${host} is too big to read safely` }
  const blocked = paths.filter((p) => !robotsAllows(txt, p))
  return blocked.length > 0
    ? { status: 'disallowed', detail: `robots.txt disallows ${blocked.join(', ')}` }
    : { status: 'allowed', detail: `robots.txt allows ${paths.join(', ')}` }
}

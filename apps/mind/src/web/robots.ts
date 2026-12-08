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

/** Line ends a robots.txt may use: CRLF, CR alone, LF, and the Unicode line and paragraph separators. */
const LINE_END = /\r\n|[\r\n\u2028\u2029]/

/**
 * A path or a rule in one form for comparing (RFC 9309 2.2.2): `%xx` of an unreserved character is that character, any other
 * `%xx` is upper case, and characters beyond ASCII are percent-encoded as UTF-8. `/%7Ea` and `/~a` compare equal.
 */
export function normalPath(s: string): string {
  const decoded = s.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => {
    const c = String.fromCharCode(parseInt(hex, 16))
    return /[A-Za-z0-9\-._~]/.test(c) ? c : `%${hex.toUpperCase()}`
  })
  let out = ''
  for (const ch of decoded) {
    if (ch.charCodeAt(0) < 0x80) out += ch
    else {
      try {
        out += encodeURIComponent(ch)
      } catch {
        // A lone surrogate cannot be encoded; it can match nothing real, so it is kept as it is.
        out += ch
      }
    }
  }
  return out
}

/** The groups of a robots.txt, parsed without a regular expression on a line, so a hostile line cannot stall it. */
function groupsOf(robots: string): Group[] {
  const groups: Group[] = []
  let last: 'agent' | 'rule' | null = null
  for (const raw of robots.split(LINE_END)) {
    const hash = raw.indexOf('#')
    const line = hash >= 0 ? raw.slice(0, hash) : raw
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (key === 'user-agent') {
      if (last === 'agent') groups.at(-1)!.agents.push(value.toLowerCase())
      else groups.push({ agents: [value.toLowerCase()], rules: [] })
      last = 'agent'
    } else if ((key === 'allow' || key === 'disallow') && groups.length > 0) {
      groups.at(-1)!.rules.push({ allow: key === 'allow', pattern: normalPath(value) })
      last = 'rule'
    }
  }
  return groups
}

/** The rules of the group that names this project, or else the general `*` group. */
function rulesFor(robots: string): Rule[] {
  const groups = groupsOf(robots)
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

/**
 * A robots.txt cut to 500 KiB and reduced to the groups that can matter (`forkling`, `*` and `AI_AGENTS`), written again in
 * the same format, so the process keeps little per host and every check gives the same answer as on the whole file.
 */
export function slimRobots(robots: string): string {
  const wanted = new Set([AGENT, '*', ...AI_AGENTS])
  return groupsOf(robots.slice(0, MAX_ROBOTS_CHARS))
    .filter((g) => g.agents.some((a) => wanted.has(a)))
    // A group with no rules gets an empty `Allow:` (it matches nothing), so the next group's names are not read as its own.
    .map((g) => [...g.agents.filter((a) => wanted.has(a)).map((a) => `User-agent: ${a}`), ...(g.rules.length > 0 ? g.rules : [{ allow: true, pattern: '' }]).map((r) => `${r.allow ? 'Allow' : 'Disallow'}: ${r.pattern}`)].join('\n'))
    .join('\n\n')
}

/** Whether robots.txt lets this project fetch the path: the group that names `forkling`, or else the `*` group. */
export function robotsAllows(robots: string, path: string): boolean {
  return decide(rulesFor(robots), path)
}

/**
 * On the open web (decided 7.6): the path must be allowed for this project (as `robotsAllows`), and also by every group that
 * names one of `AI_AGENTS` exactly. An agent with no group of its own adds nothing beyond the `*` group already applied.
 */
export function robotsAllowsOpen(robots: string, path: string): boolean {
  if (!robotsAllows(robots, path)) return false
  const groups = groupsOf(robots)
  return AI_AGENTS.every((agent) => {
    const named = groups.filter((g) => g.agents.includes(agent))
    return named.length === 0 || decide(named.flatMap((g) => g.rules), path)
  })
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
  const blocked = paths.filter((p) => !robotsAllows(txt, p))
  return blocked.length > 0
    ? { status: 'disallowed', detail: `robots.txt disallows ${blocked.join(', ')}` }
    : { status: 'allowed', detail: `robots.txt allows ${paths.join(', ')}` }
}

import { isIP } from 'node:net'
/**
 * The open web's rails on an address (spec v5 2.1, decided 7.3 and 7.5). Under v5 Merge may read any https page whose host
 * is not blocked and whose query carries no credential; the address check (`address.ts`) then refuses a host that resolves
 * to a private address. Used only when `mind/config.json` has `v5.on`; while it is off the allowlist (`allowlist.ts`) is the
 * whole list.
 *
 * Roman approves the base list (decided 7.3) and adds hosts in `mind/config.json` (`blocklist`). Both are matched on the
 * host and every parent domain: `reddit.com` blocks `old.reddit.com` too.
 */

/** Never read (the rule since v4): a forum of everything, and a meme wiki whose pages are mostly other people's posts. */
const NEVER = ['reddit.com', 'redd.it', 'knowyourmeme.com']

/** Sites that need a login to read, so a read would fail or show a sign-up wall. */
const NEEDS_LOGIN = [
  'facebook.com', 'fb.com', 'fb.me', 'instagram.com',
  'x.com', 'twitter.com',
  'linkedin.com',
  'threads.net', 'threads.com',
  'tiktok.com',
  'discord.com', 'discord.gg', 'discordapp.com',
  'patreon.com',
]

/** Link shorteners: an address that hides where it goes. */
const SHORTENERS = [
  'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'buff.ly', 'is.gd', 'v.gd', 'rebrand.ly', 'cutt.ly',
  'shorturl.at', 'tiny.cc', 'rb.gy', 't.ly', 's.id', 'lnkd.in', 'dlvr.it', 'trib.al', 'shorte.st', 'adf.ly',
]

/** A starter set of adult sites. The host-name words below catch many more. */
const ADULT = [
  'pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'redtube.com', 'youporn.com', 'spankbang.com', 'eporner.com',
  'onlyfans.com', 'fansly.com', 'chaturbate.com', 'stripchat.com', 'livejasmin.com',
]

/** A starter set of gambling, betting and real-money prediction sites (spec v5 5, "for now" rule 2). */
const BETTING = [
  'bet365.com', 'betfair.com', 'betway.com', 'betsson.com', 'unibet.com', 'williamhill.com', 'paddypower.com', 'ladbrokes.com',
  'draftkings.com', 'fanduel.com', 'pokerstars.com', '888.com', 'stake.com', 'leovegas.com', 'mrgreen.com',
  'svenskaspel.se', 'atg.se', 'polymarket.com', 'kalshi.com',
]

/** The base list in code, grouped for reading. Every entry is a lowercase host name. */
export const BASE_BLOCKLIST: Readonly<Record<'never' | 'needsLogin' | 'shorteners' | 'adult' | 'betting', readonly string[]>> = {
  never: NEVER,
  needsLogin: NEEDS_LOGIN,
  shorteners: SHORTENERS,
  adult: ADULT,
  betting: BETTING,
}

/** Every base entry, once. */
export const BASE_HOSTS: readonly string[] = [...new Set(Object.values(BASE_BLOCKLIST).flat())]

/**
 * Words that block a host when one of its name parts (split on dots and hyphens) holds them. This refuses a few innocent
 * hosts, which decided 7.3 accepts. `bet` is narrower, because it hides in so many words: a part that is `bet`, starts with
 * `bet` and a digit (`bet365`), or ends with `bet` (`unibet`). So `betterexplained` passes, and `alphabet` and `tibet` do not.
 */
export const HOST_WORDS: readonly string[] = ['casino', 'porn', 'xxx', 'poker', 'slots', 'bet']

/** A host name as it is compared: lowercase, without a trailing dot. */
export function normalHost(host: string): string {
  let h = host.trim().toLowerCase()
  // A loop, not a regular expression: a long run of dots cannot make it slow.
  let end = h.length
  while (end > 0 && h.charCodeAt(end - 1) === 46) end--
  h = h.slice(0, end)
  return h
}

/** The host and every parent domain: `a.b.example.com` gives itself, `b.example.com`, `example.com` and `com`. */
function selfAndParents(host: string): string[] {
  const labels = host.split('.')
  return labels.map((_, i) => labels.slice(i).join('.'))
}

function wordIn(host: string): string | null {
  for (const part of host.split(/[.-]/)) {
    if (!part) continue
    for (const word of HOST_WORDS) {
      if (word === 'bet') {
        if (part === 'bet' || /^bet\d/.test(part) || part.endsWith('bet')) return word
      } else if (part.includes(word)) return word
    }
  }
  return null
}

/** Why a host is blocked, or null. `extra` is Roman's list from `mind/config.json`, matched the same way. */
export function blockedBy(host: string, extra: readonly string[] = []): string | null {
  const h = normalHost(host)
  if (!h) return 'no host'
  const lists = new Set([...BASE_HOSTS, ...extra.map(normalHost)])
  const hit = selfAndParents(h).find((d) => lists.has(d))
  if (hit) return `${hit} is blocked`
  const word = wordIn(h)
  return word ? `the host name has "${word}" in it` : null
}

/** Query parameters removed before a page is read or cited (decided 7.5). */
export function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase()
  return n.startsWith('utm_') || n === 'fbclid' || n === 'gclid'
}

/** The URL without its tracking parameters. Anything that is not a URL comes back as it was. */
export function stripTracking(url: string): string {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return url
  }
  const names = [...new Set([...u.searchParams.keys()])].filter(isTrackingParam)
  if (names.length === 0) return url
  for (const name of names) u.searchParams.delete(name)
  return u.toString()
}

/** The words a credential's parameter name is made of (decided 7.5). */
const SECRET_WORDS = ['token', 'key', 'secret', 'password', 'passwd', 'pwd', 'auth', 'session', 'sessid', 'signature', 'sig', 'code', 'otp']

/** A name's parts: split on anything not a letter or digit, and at a camelCase step. `X-Amz-Signature` gives x, amz, signature. */
function nameParts(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * A part names a credential when it is one of the words, ends with one (`apikey`, `accesstoken`), or is one with a plural or an
 * id after it (`keys`, `sessionid`). `keyword` and `author` are not.
 */
function secretName(name: string): boolean {
  return nameParts(name).some((part) => SECRET_WORDS.some((w) => part === w || part.endsWith(w) || part === `${w}s` || part === `${w}id` || part === `${w}ids`))
}

const JWT = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/
/** 32 or more characters of hex or standard base64. */
const BASE64 = /^[A-Za-z0-9+/]{32,}={0,2}$/
/** 32 or more of base64url; with capitals, small letters and digits all present, so a long lowercase slug is not caught. */
const BASE64URL = /^[A-Za-z0-9_-]{32,}={0,2}$/

/** A value that looks like a key or token: a JWT, or 32 or more characters of hex, base64 or mixed base64url. */
export function secretValue(value: string): boolean {
  if (JWT.test(value)) return true
  if (BASE64.test(value)) return true
  return BASE64URL.test(value) && /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value)
}

/** Why a URL's query looks like it carries a credential, or null. Tracking parameters are left to `stripTracking`. */
export function credentialIn(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  for (const [name, value] of u.searchParams) {
    if (isTrackingParam(name)) continue
    if (secretName(name)) return `the query has a parameter named like a credential (${name.slice(0, 40)})`
    if (secretValue(value)) return `the query has a value that looks like a credential (${name.slice(0, 40)})`
  }
  return null
}

/** The longest address read on the open web. */
export const MAX_URL_CHARS = 8 * 1024

/**
 * Why Merge may not read a URL on the open web, or null when it may: https, no port, no login in the address, a host that is
 * not blocked, and no credential in the query. The address check (`address.ts`) comes after this, at every hop.
 */
export function openUrlProblem(url: string, extra: readonly string[] = []): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'not a URL'
  }
  if (url.length > MAX_URL_CHARS) return 'the address is over 8 KiB'
  if (u.protocol !== 'https:') return 'not https'
  if (u.port !== '') return 'has a port'
  if (u.username !== '' || u.password !== '') return 'has a login in the address'
  return internalName(u.hostname) ?? blockedBy(u.hostname, extra) ?? credentialIn(url)
}

/** Name endings that are only ever local or internal, never a public site's. */
export const INTERNAL_SUFFIXES: readonly string[] = ['local', 'localdomain', 'internal', 'intranet', 'lan', 'home', 'home.arpa', 'corp', 'private', 'localhost']

/**
 * Why a host name can only be internal, or null: a single label (a resolver's search domains could make it an internal name)
 * or one of `INTERNAL_SUFFIXES`. Refused before any lookup. An address written as a host is left to the address check.
 */
export function internalName(hostname: string): string | null {
  const bare = hostname.replace(/^\[|\]$/g, '')
  if (isIP(bare) !== 0) return null
  const host = normalHost(bare)
  if (!host.includes('.')) return 'a name with no dot is only ever local'
  const suffix = INTERNAL_SUFFIXES.find((s) => host === s || host.endsWith(`.${s}`))
  return suffix ? `a name ending in .${suffix} is only ever local` : null
}

/** A URL Merge may read on the open web (before the address check). */
export const openAllowed = (url: string, extra: readonly string[] = []): boolean => openUrlProblem(url, extra) === null

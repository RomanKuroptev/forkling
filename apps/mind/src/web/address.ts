import { Resolver as DnsResolver } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * The address check (spec v5 2.1 item 2, decided 7.1 and 7.2). Before every request on the open web, and again at every
 * redirect, the host is resolved and refused when any of its addresses is not public. The request is then made to the
 * address that was checked (`pinned.ts`), so a name cannot change between the check and the connection.
 */

/** Resolves a host name to its addresses. Injected in tests and the fast-forward; `systemResolver` is the real one. */
export type Resolver = (host: string) => Promise<string[]>

/** How long a lookup may take before the host counts as not resolving. */
export const RESOLVE_TIMEOUT_MS = 5_000

/** A lookup raced against a time limit: a slow resolver cannot hold up the mind. */
export function withTimeout(resolver: Resolver, ms = RESOLVE_TIMEOUT_MS): Resolver {
  return (host) =>
    new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(Object.assign(new Error(`the lookup of ${host} took over ${ms / 1000} s`), { code: 'ETIMEOUT' })), ms)
      resolver(host).then(
        (a) => (clearTimeout(timer), resolve(a)),
        (e) => (clearTimeout(timer), reject(e)),
      )
    })
}

/**
 * Every A and AAAA address of a host, asked of the DNS servers directly (`dns.Resolver`, c-ares) and not through
 * `getaddrinfo`: a slow lookup holds no thread of libuv's pool, so it cannot stall file reads or zlib. Each query gives up
 * after 2 seconds and 2 tries, the whole lookup after 5 seconds, and a lookup that ran out of time is cancelled. Names in
 * `/etc/hosts` are not read, which a public site does not need.
 */
export const systemResolver: Resolver = (host) => dnsResolver()(host)

/**
 * The same lookup, asked of the given DNS servers and not the machine's own. Only the fast-forward on a developer's machine names
 * servers (`--dns`): a machine whose only DNS server is a local stub that does not answer plain queries resolves nothing otherwise
 * (15 December 2026: every page of a real run "did not resolve"). The server always uses its own.
 */
export const dnsResolver = (servers?: readonly string[]): Resolver => (host) => {
  const dns = new DnsResolver({ timeout: 2_000, tries: 2 })
  if (servers && servers.length > 0) dns.setServers([...servers])
  const both = Promise.allSettled([dns.resolve4(host), dns.resolve6(host)]).then(([v4, v6]) => {
    const addresses = [...(v4.status === 'fulfilled' ? v4.value : []), ...(v6.status === 'fulfilled' ? v6.value : [])]
    if (addresses.length > 0) return addresses
    throw v4.status === 'rejected' ? v4.reason : v6.status === 'rejected' ? v6.reason : new Error(`${host} has no address`)
  })
  return withTimeout(() => both)(host).catch((error: unknown) => {
    dns.cancel()
    throw error
  })
}

/** A resolver from a fixed table, for tests and the fast-forward. A host not in it does not resolve. */
export function staticResolver(map: Readonly<Record<string, readonly string[]>>): Resolver {
  return async (host) => {
    const addresses = map[host]
    if (!addresses) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
    return [...addresses]
  }
}

/** A host written as an address (`127.0.0.1`, `[::1]`), not a name. The URL parser has already turned `0x7f.1` into `127.0.0.1`. */
export function isIpLiteral(host: string): boolean {
  return isIP(host.replace(/^\[|\]$/g, '')) !== 0
}

/** The server's own public addresses, from `FORKLING_PUBLIC_ADDRESSES` (a comma list). Empty when it is not set. */
export function publicAddressesFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  return (env.FORKLING_PUBLIC_ADDRESSES ?? '')
    .split(',')
    .map((a) => a.trim().toLowerCase())
    .filter((a) => isIP(a) !== 0)
}

function v4Number(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let n = 0
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return null
    n = n * 256 + Number(p)
  }
  return n
}

/** IPv4 ranges that are not public (decided 7.1), as [first address, prefix length]. */
const V4_PRIVATE: readonly [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
]

function v4Public(n: number): boolean {
  return !V4_PRIVATE.some(([base, bits]) => {
    const size = 2 ** (32 - bits)
    const start = v4Number(base)!
    return n >= start && n < start + size
  })
}

/** An IPv6 address as eight 16-bit numbers, or null. A dotted IPv4 tail (`::ffff:1.2.3.4`) is read as the last two. */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase()
  if (s.includes('%')) return null
  const lastColon = s.lastIndexOf(':')
  if (s.slice(lastColon + 1).includes('.')) {
    // The dotted tail becomes two hex groups, so the rest is read as plain IPv6.
    const n = v4Number(s.slice(lastColon + 1))
    if (n === null) return null
    s = `${s.slice(0, lastColon + 1)}${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`
  }
  const tail: number[] = []
  const halves = s.split('::')
  if (halves.length > 2) return null
  const read = (part: string): number[] | null => {
    if (part === '') return []
    const out: number[] = []
    for (const g of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null
      out.push(parseInt(g, 16))
    }
    return out
  }
  const head = read(halves[0]!)
  const rest = halves.length === 2 ? read(halves[1]!) : []
  if (!head || !rest) return null
  const known = head.length + rest.length + tail.length
  if (halves.length === 1) return known === 8 ? [...head, ...tail] : null
  if (known > 7) return null
  return [...head, ...new Array<number>(8 - known).fill(0), ...rest, ...tail]
}

/** Whether the first `bits` bits of an address equal those of a prefix. */
function inPrefix(g: readonly number[], prefix: readonly number[], bits: number): boolean {
  for (let i = 0; i < 8 && bits > 0; i++, bits -= 16) {
    const take = Math.min(16, bits)
    const mask = (0xffff << (16 - take)) & 0xffff
    if ((g[i]! & mask) !== ((prefix[i] ?? 0) & mask)) return false
  }
  return true
}

/** IPv6 ranges that are not public, with the three of decided 7.1 and three more that are never a public site's. */
const V6_PRIVATE: readonly [number[], number][] = [
  [[0xfc00], 7], // unique local
  [[0xfe80], 10], // link-local
  [[0xfec0], 10], // the old site-local (lane A's addition)
  [[0xff00], 8], // multicast
  [[0x2001, 0x0db8], 32], // documentation
  [[0x0100, 0, 0, 0], 64], // discard
  [[0x0064, 0xff9b, 0x0001], 48], // local NAT64 (lane A's addition)
]

/** The parts of 2001::/23 that IANA's special-purpose registry marks globally reachable. */
const V6_SPECIAL_PUBLIC: readonly [number[], number][] = [
  [[0x2001, 0x0001, 0, 0, 0, 0, 0, 1], 128], // port control protocol anycast
  [[0x2001, 0x0001, 0, 0, 0, 0, 0, 2], 128], // TURN anycast
  [[0x2001, 0x0001, 0, 0, 0, 0, 0, 3], 128], // DNS-SD service registration anycast
  [[0x2001, 0x0003], 32], // AMT
  [[0x2001, 0x0004, 0x0112], 48], // AS112-v6
  [[0x2001, 0x0020], 28], // ORCHIDv2
  [[0x2001, 0x0030], 28], // drone remote ID
]

/**
 * Whether an address is public: not in a range of decided 7.1. `::`, `::1` and every IPv4-compatible `::a.b.c.d` are refused
 * (lane A refuses all of `::/96`), and an IPv4 address embedded in `::ffff:0:0/96`, `64:ff9b::/96` or `2002::/16` is judged
 * as that IPv4 address. Anything that is not an address is not public.
 */
export function isPublicAddress(ip: string): boolean {
  const bare = ip.trim().replace(/^\[|\]$/g, '')
  const kind = isIP(bare)
  if (kind === 4) return v4Public(v4Number(bare)!)
  if (kind !== 6) return false
  const g = v6Groups(bare)
  if (!g) return false
  const v4At = (i: number) => g[i]! * 65536 + g[i + 1]!
  if (inPrefix(g, [0, 0, 0, 0, 0, 0], 96)) return false
  if (inPrefix(g, [0, 0, 0, 0, 0, 0xffff], 96)) return v4Public(v4At(6))
  // IPv4-translated (`::ffff:0:a.b.c.d`, SIIT): never a public site's address (lane A refuses all of it).
  if (inPrefix(g, [0, 0, 0, 0, 0xffff, 0], 96)) return false
  // 2001::/23 is special-purpose (Teredo, benchmarking, ORCHID and more): refused, but for the blocks IANA marks globally reachable.
  if (inPrefix(g, [0x2001, 0x0000], 23)) return V6_SPECIAL_PUBLIC.some(([prefix, bits]) => inPrefix(g, prefix, bits))
  if (inPrefix(g, [0x0064, 0xff9b, 0, 0, 0, 0], 96)) return v4Public(v4At(6))
  if (inPrefix(g, [0x2002], 16)) return v4Public(v4At(1))
  return !V6_PRIVATE.some(([prefix, bits]) => inPrefix(g, prefix, bits))
}

/**
 * The canonical forms of an address, for comparing it with the server's own: `4:<number>` for IPv4, `6:<eight groups>` for
 * IPv6, and for an IPv6 address that carries an IPv4 one (mapped, compatible, NAT64 or 6to4) also that IPv4 form. So
 * `::ffff:203.0.113.9`, `::FFFF:cb00:7109` and `203.0.113.9` all meet. Not an address: none.
 */
export function addressKeys(ip: string): string[] {
  const bare = ip.trim().replace(/^\[|\]$/g, '')
  const kind = isIP(bare)
  if (kind === 4) return [`4:${v4Number(bare)}`]
  if (kind !== 6) return []
  const g = v6Groups(bare)
  if (!g) return []
  const keys = [`6:${g.join(':')}`]
  const v4At = (i: number) => g[i]! * 65536 + g[i + 1]!
  if (inPrefix(g, [0, 0, 0, 0, 0, 0xffff], 96) || inPrefix(g, [0, 0, 0, 0, 0, 0], 96) || inPrefix(g, [0x0064, 0xff9b, 0, 0, 0, 0], 96)) keys.push(`4:${v4At(6)}`)
  if (inPrefix(g, [0x2002], 16)) keys.push(`4:${v4At(1)}`)
  return keys
}

/** One address as a socket wants it. */
export interface CheckedAddress {
  address: string
  family: 4 | 6
}

export type HostCheck = { ok: true; address: CheckedAddress } | { ok: false; reason: string }

/**
 * Resolves a host and judges it (decided 7.1): refused when it is written as an address, does not resolve, has any address
 * that is not public, or has the server's own address. Otherwise the first address is the one the request is pinned to.
 */
export async function checkHost(host: string, resolver: Resolver, selfAddresses: readonly string[] = []): Promise<HostCheck> {
  if (isIpLiteral(host)) return { ok: false, reason: `${host} is an address, not a name` }
  let addresses: string[]
  try {
    addresses = await resolver(host)
  } catch (error) {
    return { ok: false, reason: `${host} did not resolve (${(error as Error).message.slice(0, 80)})` }
  }
  if (addresses.length === 0) return { ok: false, reason: `${host} did not resolve` }
  // Compared in canonical form, both sides parsed, with the IPv4 inside a mapped answer too.
  const self = new Set(selfAddresses.flatMap(addressKeys))
  for (const a of addresses) {
    if (!isPublicAddress(a)) return { ok: false, reason: `${host} resolves to an address that is not public` }
    if (addressKeys(a).some((k) => self.has(k))) return { ok: false, reason: `${host} resolves to this server` }
  }
  const first = addresses[0]!
  return { ok: true, address: { address: first, family: isIP(first) === 6 ? 6 : 4 } }
}

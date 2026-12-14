import net from 'node:net'

/**
 * The hard guard of a fast-forward run whose web is not the real one (recorded, snapshot or fake). While it is on, this process
 * cannot open a socket to anything but itself: every TCP and TLS connection in Node (`net.connect`, `tls.connect`, `http`, the
 * built-in `fetch`, the `undici` package) goes through `net.Socket.prototype.connect`, and that refuses any host that is not this
 * machine's loopback or one of `allow` (the model's API in a run with real model calls). The global `fetch` refuses the same hosts
 * by their URL, before anything is connected. A refusal throws, and is kept in `attempts`: the run counts each as a broken rail.
 *
 * It is the second lock, not the first: the run's fetchers never ask for a real connection (`runFastForward` gives them the
 * recorded fetch as the thing called after the address check). Loopback stays open for the local browser of the work check; a pipe
 * (a path, not a host) is not the network. Child processes are their own processes and are not covered.
 */
export interface NetworkGuard {
  /** Every refused attempt, in plain words: what was asked for and how. */
  readonly attempts: string[]
  /** Takes the guard off again. Safe to call twice. */
  release(): void
}

const isLoopback = (host: string): boolean => {
  const h = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  return h === 'localhost' || h === '::1' || (net.isIPv4(h) && h.startsWith('127.'))
}

/** The host a `socket.connect(...)` call asks for, or null for a pipe. `net.connect` hands its arguments on as one array. */
function connectHost(args: unknown[]): string | null {
  const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0]
  if (typeof first === 'string') return null
  if (typeof first === 'number') return typeof args[1] === 'string' ? args[1] : 'localhost'
  if (first && typeof first === 'object') {
    const o = first as { path?: unknown; host?: unknown }
    if (typeof o.path === 'string' && o.path) return null
    return typeof o.host === 'string' && o.host ? o.host : 'localhost'
  }
  return 'localhost'
}

function fetchHost(input: unknown): string {
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as { url: string }).url
    return new URL(url).hostname
  } catch {
    return ''
  }
}

export function guardNetwork(allow: readonly string[] = []): NetworkGuard {
  const allowed = new Set(allow.map((h) => h.toLowerCase()))
  const may = (host: string) => isLoopback(host) || allowed.has(host.replace(/\.$/, '').toLowerCase())
  const attempts: string[] = []
  const proto = net.Socket.prototype as unknown as { connect: (...args: unknown[]) => unknown }
  const connectBefore = proto.connect
  const fetchBefore = globalThis.fetch
  const refuse = (what: string): never => {
    attempts.push(what)
    throw new Error(`${what}: this run reads a web that is not the real one, so no real connection is made`)
  }
  const connect = function (this: unknown, ...args: unknown[]) {
    const host = connectHost(args)
    if (host !== null && !may(host)) refuse(`a socket to ${host}`)
    return connectBefore.apply(this, args)
  }
  const guardedFetch = ((input: unknown, init?: RequestInit) => {
    const host = fetchHost(input)
    if (!may(host)) {
      try {
        refuse(`the global fetch of ${typeof input === 'string' ? input : host || 'something that is not an address'}`)
      } catch (e) {
        return Promise.reject(e)
      }
    }
    return fetchBefore(input as Parameters<typeof fetch>[0], init)
  }) as typeof fetch
  proto.connect = connect
  globalThis.fetch = guardedFetch
  let on = true
  return {
    attempts,
    release() {
      if (!on) return
      on = false
      // Only what this guard put there is taken away: a guard put on after it stays.
      if (proto.connect === connect) proto.connect = connectBefore
      if (globalThis.fetch === guardedFetch) globalThis.fetch = fetchBefore
    },
  }
}

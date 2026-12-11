import type { LookupFunction } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'
import type { CheckedAddress } from './address.ts'

/**
 * One request pinned to the address the check passed (decided 7.2). undici's own `fetch` with an `Agent` whose socket
 * `lookup` returns only that address, whatever name it is asked for: the name is still sent for TLS (SNI) and the
 * certificate is checked against it, but no second DNS answer can move the connection elsewhere. One agent per hop, closed
 * when the hop is done, so a kept-alive socket cannot be reused for another address.
 */
export interface PinnedFetch {
  fetch(url: string, init?: RequestInit): Promise<Response>
  close(): Promise<void>
}

/** The socket lookup that answers with the checked address only, in both the one-address and the `all` form Node uses. */
export function pinnedLookup(pin: CheckedAddress): LookupFunction {
  return ((_hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    if (options?.all) callback(null, [{ address: pin.address, family: pin.family }])
    else callback(null, pin.address, pin.family)
  }) as unknown as LookupFunction
}

export function pinnedFetch(pin: CheckedAddress): PinnedFetch {
  const agent = new Agent({ connect: { lookup: pinnedLookup(pin) } })
  return {
    async fetch(url, init) {
      // undici's Response is the WHATWG Response the rest of the fetcher reads; only its type comes from another package.
      return (await undiciFetch(url, { ...((init ?? {}) as object), dispatcher: agent })) as unknown as Response
    },
    async close() {
      await agent.destroy().catch(() => {})
    },
  }
}

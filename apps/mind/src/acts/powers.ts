import { isRunningTrial, type AdapterId, type Powers, type Proposal } from '@forkling/schema'
import { writePowers } from '../tick/write.ts'
import { readPowers, readProposals } from '../world.ts'
import { v5OnIn } from './adapter.ts'

/**
 * Powers (decided 5.5). `mind/powers.json` is derived from the proposal files, which lane B's queue writes from Roman's labels. A power is
 * granted only from `granted`: the needs as they stood when Roman's yes was read, written once by that code. A proposal's current `needs`
 * never grant anything, so a need added after the yes is never granted. A trial in trial or review holds its powers as `trial`, `kept` as
 * `kept`; `dropped`, `ended`, `no`, a proposal that is gone, or an adapter no longer in `granted` revokes. A power is one adapter for one
 * proposal, so revoking one trial's power leaves the same adapter granted while another running trial holds it. A revoked power never
 * comes back on its own: that would take a new proposal and a new yes.
 */
export function syncPowers(proposals: readonly Pick<Proposal, 'id' | 'state' | 'granted'>[], powers: Powers, nowIso: string): Powers {
  const byId = new Map(proposals.map((p) => [p.id, p]))
  const next: Powers = powers.map((power) => {
    if (power.state === 'revoked') return power
    const p = byId.get(power.proposal)
    if (!p || !isRunningTrial(p.state) || !(p.granted ?? []).includes(power.adapter)) return { ...power, state: 'revoked' }
    return { ...power, state: p.state === 'kept' ? 'kept' : 'trial' }
  })
  for (const p of proposals) {
    if (!isRunningTrial(p.state)) continue
    for (const adapter of p.granted ?? []) {
      if (next.some((x) => x.adapter === adapter && x.proposal === p.id)) continue
      next.push({ adapter, proposal: p.id, grantedAt: nowIso, state: p.state === 'kept' ? 'kept' : 'trial', approvalsInARow: 0 })
    }
  }
  return next
}

/** Whether an adapter is granted: held by at least one power in trial or kept. */
export const isGranted = (powers: Powers, adapter: AdapterId): boolean => powers.some((p) => p.adapter === adapter && p.state !== 'revoked')

/** Whether an adapter is granted for one trial in particular: an act belongs to the trial whose yes granted its adapter. */
export const isGrantedFor = (powers: Powers, adapter: AdapterId, proposal: string): boolean => powers.some((p) => p.adapter === adapter && p.proposal === proposal && p.state !== 'revoked')

/** The granted adapters, each once, sorted. */
export const grantedAdapters = (powers: Powers): AdapterId[] => [...new Set(powers.filter((p) => p.state !== 'revoked').map((p) => p.adapter))].sort()

/** The intake step: reads the proposals and `mind/powers.json`, writes the powers when they changed. Returns whether the file changed. */
export function syncPowersStep(dir: string, nowIso: string): boolean {
  if (!v5OnIn(dir)) return false
  const before = readPowers(dir)
  const after = syncPowers(readProposals(dir), before, nowIso)
  return JSON.stringify(before) === JSON.stringify(after) ? false : writePowers(dir, after)
}

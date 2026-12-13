import { readMoney, syncLedger } from '../credits.ts'
import type { Tick } from '../tick/context.ts'
import { pollDue } from './quest-mind.ts'

/** How often the pinned ledger issue is read. */
export const LEDGER_POLL_MS = 5 * 60_000

/**
 * The ledger's intake (lane C's `syncLedger`, the caller C.md asks of lane B): one poll of the pinned ledger issue every 5 minutes,
 * under v5 only (it runs from `V5_INTAKE`, and `syncLedger` checks the switch itself). What it books is in `brain/credits.json`,
 * written by `syncLedger` and committed with the tick; the tick's money is read again from disk, so this tick's guard sees it. Not in
 * a dry run, and not without an issue client. A failure is noted and the tick goes on; the credits on disk are left as they were.
 */
export async function ledgerStep(t: Tick): Promise<void> {
  const issues = t.deps.issues
  if (!issues || t.deps.dryRun) return
  if (!pollDue(t, 'ledger', LEDGER_POLL_MS)) return
  try {
    const result = await syncLedger({ issues, dir: t.dir })
    if (result.changed) {
      t.credits = readMoney(t.dir)
      t.parts.push('ledger booked')
    }
  } catch (e) {
    t.notes.push(`ledger: the pinned ledger issue could not be read (${(e as Error).message.slice(0, 160)})`)
  }
}

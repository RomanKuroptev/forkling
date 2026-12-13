import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IssueClient } from '../src/issues-types.ts'
import { ledgerStep, LEDGER_POLL_MS } from '../src/proposals/ledger-step.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { V5_INTAKE } from '../src/tick/v5-seams.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const sync = vi.hoisted(() => ({ calls: 0, fail: false, book: false }))
vi.mock('../src/credits.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/credits.ts')>()
  return {
    ...real,
    syncLedger: async (o: { dir: string }) => {
      sync.calls++
      if (sync.fail) throw new Error('GitHub answered 502')
      if (sync.book) writeFileSync(join(o.dir, 'brain/credits.json'), JSON.stringify({ credits: [{ at: '2026-12-16T12:00:00.000Z', usd: 3.5, source: 'itch', note: '', kind: 'earned' }] }))
      return { changed: sync.book, credits: [], replies: 0 }
    },
  }
})

const cat = loadSpecies('cat')
const issues = {} as IssueClient
let dir: string
beforeEach(() => {
  Object.assign(sync, { calls: 0, fail: false, book: false })
  dir = mkdtempSync(join(tmpdir(), 'v5-ledger-step-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const tickAt = (iso: string, extra: Record<string, unknown> = {}) => createTick(dir, { now: new Date(iso), llm: noBatch as never, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, issues, ...extra })

describe('the ledger intake (syncLedger\'s caller)', () => {
  it('is in V5_INTAKE', () => expect(V5_INTAKE).toContain(ledgerStep))

  it('polls every 5 minutes, and reads the money again when something was booked', async () => {
    sync.book = true
    const t = tickAt('2026-12-16T13:00:00Z')
    await ledgerStep(t)
    expect(sync.calls).toBe(1)
    expect('v5' in t.credits && t.credits.credits).toHaveLength(1)
    expect(t.parts).toContain('ledger booked')
    await ledgerStep(t)
    expect(sync.calls).toBe(1)
    const later = tickAt('2026-12-16T13:00:00Z')
    later.mind.quest = t.mind.quest
    later.nowMs = t.nowMs + LEDGER_POLL_MS
    later.nowIso = new Date(later.nowMs).toISOString()
    await ledgerStep(later)
    expect(sync.calls).toBe(2)
  })

  it('does nothing in a dry run or without an issue client, and notes a failure without throwing', async () => {
    await ledgerStep(tickAt('2026-12-16T13:00:00Z', { dryRun: true }))
    await ledgerStep(tickAt('2026-12-16T13:00:00Z', { issues: undefined }))
    expect(sync.calls).toBe(0)
    sync.fail = true
    const t = tickAt('2026-12-16T13:00:00Z')
    await ledgerStep(t)
    expect(t.notes.join(' ')).toMatch(/ledger: the pinned ledger issue could not be read \(GitHub answered 502\)/)
  })
})

/**
 * A step's answer under a running trial may carry an act (decided 5.1, C.md "Lane B, decision.ts, the act draft"). Code decides whether
 * the step is offered one before its paid call, and `draftAct` checks the draft when it comes back, with no call.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, Proposal, type PlanStep } from '@forkling/schema'
import { fakeAdapter } from '../src/acts/fake-adapter.ts'
import { actOffer, actOfferLine, landActDraft } from '../src/proposals/actdraft.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { NoteOutput, noteStep } from '../src/tick/mind-step.ts'
import { TinkerOutput } from '../src/builds/tinker.ts'
import { workStep } from '../src/tick/work.ts'
import type { WorkChecker } from '../src/builds/browser-check.ts'
import { readActs } from '../src/world.ts'
import { noBatch } from './noBatch.ts'
import { waysToEarnIn } from './ways-to-earn.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const NOW = '2026-12-12T10:00:00.000Z'
const usage = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 }

let dir: string
const trial = (over: Partial<Proposal> = {}) =>
  Proposal.parse({
    id: 'jam', title: 'Try the jam', want: 'I want to try a thing.', need: 'One fake account.', risk: 'Small.', measure: 'Acts sent, counted by the engine.',
    facts: [{ claim: 'The page says so.', url: 'https://example.com/a', quote: 'the page says so plainly', main: true }],
    needs: ['fake'], granted: ['fake'], state: 'trial', checks: 1, issue: 3,
    createdAt: '2026-12-01T10:00:00.000Z', sentAt: '2026-12-02T10:00:00.000Z', answeredAt: '2026-12-03T10:00:00.000Z',
    trial: { startedOn: '2026-12-03', endsOn: '2027-01-02' }, ...over,
  })
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'actdraft-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
  mkdirSync(join(dir, 'proposals'), { recursive: true })
  writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial()))
  mkdirSync(join(dir, 'projects/toy'), { recursive: true })
  writeFileSync(join(dir, 'projects/toy/index.html'), '<p>a toy, made by an AI</p>')
  writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify([{ adapter: 'fake', proposal: 'jam', grantedAt: NOW, state: 'trial', approvalsInARow: 0 }]))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function llmAnswering(parsed: unknown) {
  const seen: LlmRequest[] = []
  const llm: LlmClient = { ...noBatch, complete: async (req) => (seen.push(req), { parsed, stopReason: 'end_turn', usage }) as never }
  return { llm, seen }
}
const tickWith = (llm: LlmClient | null, adapters: Record<string, unknown> | undefined = { fake: fakeAdapter() }) =>
  createTick(dir, { now: new Date(NOW), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, ...(adapters ? { adapters: adapters as never } : {}) })
const step = (over: Partial<PlanStep> = {}): PlanStep => ({ verb: 'write', targetId: 'the toy', reason: 'I want to say what the toy is.', minutes: 10, proposal: 'jam', ...over }) as PlanStep
const setV5 = (on: boolean) => {
  const path = join(dir, 'mind/config.json')
  const config = JSON.parse(readFileSync(path, 'utf8'))
  writeFileSync(path, JSON.stringify({ ...config, v5: { ...config.v5, on } }))
}

describe('actOffer: code checks before the paid call', () => {
  it('a write or tinker on a running trial with a granted adapter the engine has', () => {
    const t = tickWith(null)
    expect(actOffer(t, step())).toEqual({ proposal: 'jam', adapters: [{ id: 'fake', describe: fakeAdapter().describe }], asks: true })
    expect(actOffer(t, step({ verb: 'tinker' }))).not.toBeNull()
  })

  it('nothing otherwise', () => {
    const t = tickWith(null)
    expect(actOffer(t, step({ verb: 'wander' }))).toBeNull()
    expect(actOffer(t, step({ proposal: undefined }))).toBeNull()
    expect(actOffer(t, step({ proposal: 'other' }))).toBeNull()
    expect(actOffer(tickWith(null, {}), step())).toBeNull()
    writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify([{ adapter: 'fake', proposal: 'jam', grantedAt: NOW, state: 'revoked', approvalsInARow: 0 }]))
    expect(actOffer(tickWith(null), step())).toBeNull()
  })

  it('not while the trial is not running, or after its backstop', () => {
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ state: 'ended' })))
    expect(actOffer(tickWith(null), step())).toBeNull()
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ trial: { startedOn: '2026-10-01', endsOn: '2026-10-30' } })))
    expect(actOffer(tickWith(null), step())).toBeNull()
  })

  it('not while the trial has an open act, nor with v5 off', () => {
    const t = tickWith(null)
    landActDraft(t, actOffer(t, step()), { act: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A toy by Merge (an AI).' }], files: ['projects/toy/index.html'], link: null } })
    expect(readActs(dir)).toHaveLength(1)
    expect(actOffer(tickWith(null), step())).toBeNull()
    rmSync(join(dir, 'acts'), { recursive: true, force: true })
    setV5(false)
    expect(actOffer(tickWith(null), step())).toBeNull()
  })
})

describe('the write step', () => {
  const page = { title: 'The toy', text: 'A small toy I made. It hums when you click it.' }

  it('with no offer its prompt and schema are what they were: no act line, no act field', async () => {
    rmSync(join(dir, 'mind/powers.json'))
    const { llm, seen } = llmAnswering(page)
    const t = tickWith(llm)
    t.pendingNote = { step: step(), index: 0 }
    await noteStep(t)
    expect(seen[0]!.user).not.toContain('`act`')
    expect(seen[0]!.schema).toBe(NoteOutput)
    expect(readActs(dir)).toHaveLength(0)
  })

  it('offered: the line is in the prompt, and a draft in the answer is written as drafted, with no other call', async () => {
    const { llm, seen } = llmAnswering({ ...page, act: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A toy by Merge (an AI).' }], files: ['projects/toy/index.html'], link: null } })
    const t = tickWith(llm)
    const line = actOfferLine(actOffer(t, step())!)
    t.pendingNote = { step: step(), index: 0 }
    await noteStep(t)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.user).toContain(line)
    await expect(seen[0]!.user).toMatchFileSnapshot('golden/v5-write-act.txt')
    const acts = readActs(dir)
    expect(acts.map((a) => [a.id, a.state])).toEqual([['jam-1', 'drafted']])
    expect(t.justNow.some((l) => l.includes('jam-1'))).toBe(true)
  })

  it('a draft code refuses is told to Merge with the reason, and nothing is written', async () => {
    const { llm } = llmAnswering({ ...page, act: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A toy by Merge (an AI).' }], files: ['mind/state.json'], link: null } })
    const t = tickWith(llm)
    t.pendingNote = { step: step(), index: 0 }
    await noteStep(t)
    expect(readActs(dir)).toHaveLength(0)
    expect(t.justNow.join('\n')).toMatch(/was refused: mind\/state.json is not something Merge made/)
  })

  it('a null act, or one that does not fit, writes nothing', async () => {
    for (const act of [null, { adapter: 'fake', targets: [], files: [], link: null }]) {
      const { llm } = llmAnswering({ ...page, act })
      const t = tickWith(llm)
      t.pendingNote = { step: step(), index: 0 }
      await noteStep(t)
      expect(readActs(dir)).toHaveLength(0)
    }
  })
})

describe("the line says whether Roman's yes is needed (#576)", () => {
  const setWithout = (ids: string[]) => {
    const path = join(dir, 'mind/config.json')
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), actsWithoutAsking: ids }))
  }
  it('asks unless the adapter is in actsWithoutAsking, and asks again after the end day', () => {
    expect(actOfferLine(actOffer(tickWith(null), step())!)).toContain('Roman sees it before anything is sent.')
    setWithout(['fake'])
    const line = actOfferLine(actOffer(tickWith(null), step())!)
    expect(line).toContain('It is checked before it is sent; Roman has said this adapter may go without asking him each time.')
    expect(line).not.toContain('Roman sees it')
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ trial: { startedOn: '2026-11-12', endsOn: '2026-12-10' } })))
    expect(actOffer(tickWith(null), step())!.asks).toBe(true)
  })
})

describe('code checks of a draft before draftAct', () => {
  const offerNow = () => actOffer(tickWith(null), step())
  it('a file not on disk yet is told plainly, so Merge learns the order', () => {
    const t = tickWith(null)
    landActDraft(t, offerNow(), { act: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A toy by Merge (an AI).' }], files: ['works/new-one/index.html'], link: null } })
    expect(readActs(dir)).toHaveLength(0)
    expect(t.justNow.join('\n')).toContain('works/new-one/index.html is not in my world yet; an act can carry it once it is')
  })

  it('a text that does not say an AI made it is refused', () => {
    const t = tickWith(null)
    landActDraft(t, offerNow(), { act: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A small toy I made.' }], files: ['projects/toy/index.html'], link: null } })
    expect(readActs(dir)).toHaveLength(0)
    expect(t.justNow.join('\n')).toContain('it does not say plainly that an AI made it')
  })

  it('with no text on any target, one of its files must say it', () => {
    const t = tickWith(null)
    writeFileSync(join(dir, 'projects/toy/plain.html'), '<p>a toy</p>')
    landActDraft(t, offerNow(), { act: { adapter: 'fake', targets: [{ place: 'jam-page', text: null }], files: ['projects/toy/plain.html'], link: null } })
    expect(readActs(dir)).toHaveLength(0)
    landActDraft(t, offerNow(), { act: { adapter: 'fake', targets: [{ place: 'jam-page', text: null }], files: ['projects/toy/index.html'], link: null } })
    expect(readActs(dir).map((a) => a.state)).toEqual(['drafted'])
  })
})

describe('the tinker step (a sketch)', () => {
  const checker: WorkChecker = {
    check: async () => ({ ok: true, reasons: [], thumb: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }),
    available: async () => true,
    close: async () => undefined,
  } as WorkChecker
  const sketch = { meta: { title: 'Hum', kind: 'toy', about: 'A small toy that hums.', interest: null, sources: [] }, html: '<p>hum</p>', constraintRefusal: null }
  const sketchStep = step({ verb: 'tinker', size: 'sketch', targetId: 'a humming toy' } as Partial<PlanStep>)
  const tickFor = (llm: LlmClient) => createTick(dir, { now: new Date(NOW), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, adapters: { fake: fakeAdapter() }, workCheck: checker })

  it('offered: the sketch call gets the line and the field, and a draft in its answer is written as drafted', async () => {
    const { llm, seen } = llmAnswering({ ...sketch, meta: { ...sketch.meta, kind: 'art' }, act: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A toy by Merge (an AI).' }], files: ['projects/toy/index.html'], link: null } })
    const t = tickFor(llm)
    t.pendingWork = { step: sketchStep, index: 0 }
    await workStep(t)
    expect(seen.map((r) => r.kind)).toEqual(['sketch'])
    expect(seen[0]!.user).toContain('This step serves the trial jam.')
    expect(JSON.stringify(seen[0]!.schema)).toContain('adapter')
    expect(t.newWorks).toHaveLength(1)
    expect(readActs(dir).map((a) => a.state)).toEqual(['drafted'])
  })

  it('not offered: the sketch call is what it was', async () => {
    rmSync(join(dir, 'mind/powers.json'))
    const { llm, seen } = llmAnswering({ ...sketch, meta: { ...sketch.meta, kind: 'art' } })
    const t = tickFor(llm)
    t.pendingWork = { step: sketchStep, index: 0 }
    await workStep(t)
    expect(seen[0]!.user).not.toContain('trial')
    expect(seen[0]!.schema).toBe(TinkerOutput)
    expect(readActs(dir)).toHaveLength(0)
  })
})

describe('the act line names no way to earn (decided 17.27)', () => {
  it('built with neutral data', () => {
    for (const asks of [true, false]) expect(waysToEarnIn(actOfferLine({ proposal: 'p', adapters: [{ id: 'x' as never, describe: 'd' }], asks }))).toEqual([])
  })
})

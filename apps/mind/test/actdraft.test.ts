/**
 * A step's answer under a running trial may carry an act (decided 5.1, C.md "Lane B, decision.ts, the act draft"). Code decides whether
 * the step is offered one before its paid call, and `draftAct` checks the draft when it comes back, with no call.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, Proposal, Souvenir, type PlanStep } from '@forkling/schema'
import { fakeAdapter } from '../src/acts/fake-adapter.ts'
import { actOffer, actOfferLine, landActDraft, OUTSIDE_ROOTS, saysAi } from '../src/proposals/actdraft.ts'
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
const CLEAN = { user: 'a prompt with no data in it', untrusted: false }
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

const offerAt = (t: ReturnType<typeof tickWith>, s: PlanStep = step()) => actOffer(t, s, CLEAN)
const draftOf = (over: Record<string, unknown> = {}) => ({ act: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A toy by Merge (an AI).' }], files: ['projects/toy/index.html'], link: null, ...over } })
const setWithout = (ids: string[]) => {
  const path = join(dir, 'mind/config.json')
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), actsWithoutAsking: ids }))
}
const FAKE = { id: 'fake', describe: fakeAdapter().describe }

describe('actOffer: code checks before the paid call', () => {
  it('a write or tinker on a running trial with a granted adapter the engine has', () => {
    const t = tickWith(null)
    expect(offerAt(t)).toEqual({ proposal: 'jam', adapters: [{ ...FAKE, asks: true }] })
    expect(offerAt(t, step({ verb: 'tinker' }))).not.toBeNull()
  })

  it('nothing otherwise', () => {
    const t = tickWith(null)
    expect(offerAt(t, step({ verb: 'wander' }))).toBeNull()
    expect(offerAt(t, step({ proposal: undefined }))).toBeNull()
    expect(offerAt(t, step({ proposal: 'other' }))).toBeNull()
    expect(offerAt(tickWith(null, {}))).toBeNull()
    writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify([{ adapter: 'fake', proposal: 'jam', grantedAt: NOW, state: 'revoked', approvalsInARow: 0 }]))
    expect(offerAt(tickWith(null))).toBeNull()
  })

  it('not while the trial is not running, or after its backstop', () => {
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ state: 'ended' })))
    expect(offerAt(tickWith(null))).toBeNull()
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ trial: { startedOn: '2026-10-01', endsOn: '2026-10-30' } })))
    expect(offerAt(tickWith(null))).toBeNull()
  })

  it('not while the trial has an open act, nor with v5 off', () => {
    const t = tickWith(null)
    landActDraft(t, offerAt(t), draftOf())
    expect(readActs(dir)).toHaveLength(1)
    expect(offerAt(tickWith(null))).toBeNull()
    rmSync(join(dir, 'acts'), { recursive: true, force: true })
    setV5(false)
    expect(offerAt(tickWith(null))).toBeNull()
  })

  it('never beside web text or a visitor note: a data block in the prompt, or a step that read on a trip or answers a note', () => {
    const t = tickWith(null)
    expect(actOffer(t, step(), { user: 'x\n<data source="trail">\npage\n</data>', untrusted: false })).toBeNull()
    expect(actOffer(t, step(), { user: 'x\n< DATA source="note">', untrusted: false })).toBeNull()
    expect(actOffer(t, step(), { user: 'no block', untrusted: true })).toBeNull()
    expect(actOffer(t, step(), CLEAN)).not.toBeNull()
  })

  it('after a returned act, one new draft a local day per trial', () => {
    const t = tickWith(null)
    landActDraft(t, offerAt(t), draftOf())
    const act = readActs(dir)[0]!
    writeFileSync(join(dir, `acts/${act.id}.json`), JSON.stringify({ ...act, state: 'failed', reason: 'returned by the second reader: no' }))
    // The draft of today was the one returned: no second one today.
    expect(offerAt(t)).toBeNull()
    const tomorrow = createTick(dir, { now: new Date('2026-12-13T10:00:00.000Z'), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, adapters: { fake: fakeAdapter() } as never })
    tomorrow.mind = t.mind
    expect(offerAt(tomorrow)).not.toBeNull()
    // An act that failed for another reason (not returned) does not hold the day.
    writeFileSync(join(dir, `acts/${act.id}.json`), JSON.stringify({ ...act, state: 'failed', reason: 'its trial is gone' }))
    expect(offerAt(t)).not.toBeNull()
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
    const { llm, seen } = llmAnswering({ ...page, ...draftOf() })
    const t = tickWith(llm)
    const line = actOfferLine(offerAt(t)!)
    t.pendingNote = { step: step(), index: 0 }
    await noteStep(t)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.user).toContain(line)
    await expect(seen[0]!.user).toMatchFileSnapshot('golden/v5-write-act.txt')
    expect(readActs(dir).map((a) => [a.id, a.state])).toEqual([['jam-1', 'drafted']])
    expect(t.justNow.some((l) => l.includes('jam-1'))).toBe(true)
  })

  it('a write that read on a trip is not offered an act', async () => {
    const { llm, seen } = llmAnswering({ ...page, ...draftOf() })
    const t = tickWith(llm)
    t.newTrails.push({ id: '2026-12-12-1', date: '2026-12-12', purpose: 'p', start: { kind: 'topic', value: 'the toy' }, pages: [{ url: 'https://example.com/t', title: 'Toys', reaction: 'nice' }] } as never)
    t.pendingNote = { step: step(), index: 0 }
    await noteStep(t)
    expect(seen[0]!.user).toContain('<data source="trail">')
    expect(seen[0]!.user).not.toContain('`act`')
    expect(seen[0]!.schema).toBe(NoteOutput)
    expect(readActs(dir)).toHaveLength(0)
  })

  it('a draft code refuses is told to Merge with the reason, and nothing is written', async () => {
    const { llm } = llmAnswering({ ...page, ...draftOf({ files: ['mind/state.json'] }) })
    const t = tickWith(llm)
    t.pendingNote = { step: step(), index: 0 }
    await noteStep(t)
    expect(readActs(dir)).toHaveLength(0)
    expect(t.justNow.join('\n')).toContain(`was refused: ${OUTSIDE_ROOTS}`)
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

describe("who sees it: the queue's own rule (asksFirstIn), per adapter (#576, the safety check of #588)", () => {
  const ASKS = 'A second reader and then Roman see it before anything is sent.'
  const WITHOUT = "A second reader checks it, and then it is sent without Roman's yes each time, as he allowed for this adapter; its issue is the record."
  const drafted = () => {
    const t = tickWith(null)
    const offer = offerAt(t)
    landActDraft(t, offer, draftOf())
    return { offer, said: t.justNow.join('\n') }
  }

  it('asks: the line and the drafted message say Roman sees it', () => {
    const { offer, said } = drafted()
    expect(actOfferLine(offer!)).toContain('Roman sees it before anything is sent. Otherwise')
    expect(said).toContain(ASKS)
  })

  it('without asking, within the trial: neither says Roman sees it', () => {
    setWithout(['fake'])
    const { offer, said } = drafted()
    expect(actOfferLine(offer!)).toContain('It is checked before it is sent; Roman has said this adapter may go without asking him each time.')
    expect(actOfferLine(offer!)).not.toContain('Roman sees it')
    expect(said).toContain(WITHOUT)
    expect(said).not.toContain(ASKS)
  })

  it('without asking, past the end day: Roman sees it again', () => {
    setWithout(['fake'])
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ trial: { startedOn: '2026-11-12', endsOn: '2026-12-10' } })))
    const { offer, said } = drafted()
    expect(offer!.adapters[0]!.asks).toBe(true)
    expect(said).toContain(ASKS)
  })

  it('a trial in review: Roman sees it', () => {
    setWithout(['fake'])
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ state: 'review', trial: { startedOn: '2026-11-12', endsOn: '2026-12-10' } })))
    const offer = offerAt(tickWith(null))!
    expect(offer.adapters[0]!.asks).toBe(true)
    expect(actOfferLine(offer)).toContain('Roman sees it before anything is sent. Otherwise')
  })

  it('mixed adapters: the line names the one that goes without asking', () => {
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(trial({ needs: ['fake', 'auto'], granted: ['fake', 'auto'] })))
    writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify(['fake', 'auto'].map((adapter) => ({ adapter, proposal: 'jam', grantedAt: NOW, state: 'trial', approvalsInARow: 0 }))))
    setWithout(['auto'])
    const t = tickWith(null, { fake: fakeAdapter(), auto: { ...fakeAdapter(), id: 'auto' } })
    const offer = offerAt(t)!
    expect(offer.adapters.map((a) => [a.id, a.asks])).toEqual([['fake', true], ['auto', false]])
    expect(actOfferLine(offer)).toContain('Roman sees it before anything is sent, except through auto: an act through that adapter is checked and then sent without asking him each time, as he allowed.')
    landActDraft(t, offer, draftOf({ adapter: 'auto' }))
    expect(t.justNow.join('\n')).toContain(WITHOUT)
  })
})

describe('paths: nothing outside the roots is looked at, and every such path gets one refusal (#588)', () => {
  it("the reviewer's paths", () => {
    writeFileSync(join(dir, '..', 'secret-with-ai.txt'), 'token=abc made by an AI')
    const said = new Set<string>()
    for (const f of ['../secret-with-ai.txt', '../no-such-file.txt', 'brain/budget.json', '.git/config', 'self/seed.md', 'projects/../brain/budget.json', '/dev/zero', 'C:/Windows/win.ini', 'projects\\toy\\index.html', 'projects/.hidden', 'projects//x', 'mind/state.json']) {
      const t = tickWith(null)
      landActDraft(t, offerAt(t), draftOf({ targets: [{ place: 'p', text: null }], files: [f] }))
      said.add(t.justNow.join(' '))
    }
    expect([...said]).toEqual([`The act I drafted for the trial jam was refused: ${OUTSIDE_ROOTS}.`])
    expect(OUTSIDE_ROOTS).toBe('an act carries only files under projects/, works/, art/, fieldnotes/ or notebook/')
    expect(readActs(dir)).toHaveLength(0)
    rmSync(join(dir, '..', 'secret-with-ai.txt'))
  })

  it('a file not on disk yet is told plainly, so Merge learns the order', () => {
    const t = tickWith(null)
    landActDraft(t, offerAt(t), draftOf({ files: ['works/new-one/index.html'] }))
    expect(readActs(dir)).toHaveLength(0)
    expect(t.justNow.join('\n')).toContain('works/new-one/index.html is not in my world yet; an act can carry it once it is')
  })

  it('a folder, not a file, is refused by draftAct, never read', () => {
    const t = tickWith(null)
    landActDraft(t, offerAt(t), draftOf({ files: ['projects/toy'] }))
    expect(readActs(dir)).toHaveLength(0)
    expect(t.justNow.join('\n')).toContain('projects/toy is not a file')
  })
})

describe('the AI floor (code, before the second reader)', () => {
  const says = (text: string | null, files: string[] = []) => saysAi({ targets: [{ place: 'p', text }], files }, dir)
  it('a plain statement passes; a denial fails, whatever else the text says', () => {
    for (const x of ['A toy by Merge (an AI).', 'I am an AI.', 'Made by AI.', 'AI-made toy.', 'Written by an artificial intelligence.']) expect(says(x), x).toBe(true)
    for (const x of ['This is not an AI project.', 'No AI was used.', 'A human, not an AI, made this.', 'AI-free, handmade.', 'Made by a person. (Definitely not an AI.)', 'Made by an AI? Never AI.', 'Written by Merge, a bot.', 'A small toy I made.'])
      expect(says(x), x).toBe(false)
  })

  it('every target text must say it', () => {
    expect(saysAi({ targets: [{ place: 'a', text: 'By an AI.' }, { place: 'b', text: 'A toy.' }], files: [] }, dir)).toBe(false)
  })

  it('a file counts only when no target has text, and not inside an HTML comment', () => {
    writeFileSync(join(dir, 'projects/toy/hidden.html'), '<!-- made by an AI --><p>I made this toy by hand.</p>')
    expect(says(null, ['projects/toy/hidden.html'])).toBe(false)
    expect(says(null, ['projects/toy/index.html'])).toBe(true)
    expect(says('A toy.', ['projects/toy/index.html'])).toBe(false)
  })

  it('refused with a plain reason', () => {
    const t = tickWith(null)
    landActDraft(t, offerAt(t), draftOf({ targets: [{ place: 'jam-page', text: 'A small toy I made.' }] }))
    expect(readActs(dir)).toHaveLength(0)
    expect(t.justNow.join('\n')).toContain('it does not say plainly that an AI made it')
  })
})

describe('the tinker step (a sketch)', () => {
  const checker: WorkChecker = {
    check: async () => ({ ok: true, reasons: [], thumb: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }),
    available: async () => true,
    close: async () => undefined,
  } as WorkChecker
  const sketch = { meta: { title: 'Hum', kind: 'art', about: 'A small toy that hums.', interest: null, sources: [] }, html: '<p>hum</p>', constraintRefusal: null }
  const sketchStep = step({ verb: 'tinker', size: 'sketch', targetId: 'a humming toy' } as Partial<PlanStep>)
  const tickFor = (llm: LlmClient) => createTick(dir, { now: new Date(NOW), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, adapters: { fake: fakeAdapter() }, workCheck: checker })

  it('offered only when its prompt has no data block: then the sketch call gets the line and the field, and a draft is written', async () => {
    const { llm, seen } = llmAnswering({ ...sketch, ...draftOf() })
    const t = tickFor(llm)
    t.pendingWork = { step: sketchStep, index: 0 }
    await workStep(t)
    expect(seen.map((r) => r.kind)).toEqual(['sketch'])
    expect(seen[0]!.user).not.toMatch(/<data\b/)
    expect(seen[0]!.user).toContain('This step serves the trial jam.')
    expect(seen[0]!.schema).not.toBe(TinkerOutput)
    expect(readActs(dir).map((a) => a.state)).toEqual(['drafted'])
  })

  it('a sketch whose prompt carries web text (a souvenir from a page) is not offered an act', async () => {
    mkdirSync(join(dir, 'souvenirs'), { recursive: true })
    writeFileSync(join(dir, 'souvenirs/2026-12-11-tide.json'), JSON.stringify(Souvenir.parse({ kind: 'quote', id: 's1', why: 'it stuck', content: 'the tide keeps its own time', source: { url: 'https://en.wikipedia.org/wiki/Tide', title: 'Tide', fetchedAt: NOW } })))
    const { llm, seen } = llmAnswering({ ...sketch, ...draftOf() })
    const t = tickFor(llm)
    t.pendingWork = { step: sketchStep, index: 0 }
    await workStep(t)
    expect(seen[0]!.user).toContain('<data source="souvenirs">')
    expect(seen[0]!.user).not.toContain('This step serves the trial')
    expect(seen[0]!.schema).toBe(TinkerOutput)
    expect(readActs(dir)).toHaveLength(0)
  })

  it('not offered: the sketch call is what it was', async () => {
    rmSync(join(dir, 'mind/powers.json'))
    const { llm, seen } = llmAnswering(sketch)
    const t = tickFor(llm)
    t.pendingWork = { step: sketchStep, index: 0 }
    await workStep(t)
    expect(seen[0]!.user).not.toContain('trial')
    expect(seen[0]!.schema).toBe(TinkerOutput)
    expect(readActs(dir)).toHaveLength(0)
  })
})

describe('the act line names no way to earn (decided 17.27)', () => {
  it('built with neutral data, in every who-sees form', () => {
    const a = (id: string, asks: boolean) => ({ id: id as never, describe: 'd', asks })
    for (const adapters of [[a('x', true)], [a('x', false)], [a('x', false), a('y', false)], [a('x', true), a('y', false)]]) expect(waysToEarnIn(actOfferLine({ proposal: 'p', adapters }))).toEqual([])
  })
})

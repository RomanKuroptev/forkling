import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BudgetLedger, Forkling, MindState, Wants, type SleepRewriteAnswer } from '@forkling/schema'
import { sleepWindow } from '@forkling/sim'
import type { BatchOutcome, LlmClient, LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { appendStream } from '../src/stream.ts'
import { buildSleepUser } from '../src/prompts/sleep.ts'
import { fitLogbook } from '../src/tick/sleep.ts'
import { runTick } from '../src/tick.ts'

const templates = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const cat = loadSpecies('cat')
const DAY = '2026-11-03'
const usage = { input: 20_000, cacheRead: 0, cacheWrite: 0, output: 3_000 }

let dir: string
const file = (rel: string) => join(dir, rel)
const json = (rel: string) => JSON.parse(readFileSync(file(rel), 'utf8'))
const window = () => {
  const f = Forkling.parse(json('forkling.json'))
  return sleepWindow(DAY, f.seed, f.timezone)
}
const nextWake = () => {
  const f = Forkling.parse(json('forkling.json'))
  return sleepWindow('2026-11-04', f.seed, f.timezone).wakeMs
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'logbook-'))
  copyFileSync(join(templates, 'forkling.json'), file('forkling.json'))
  appendStream(dir, DAY, [{ at: '2026-11-03T09:00:00Z', kind: 'made', text: 'Kept a souvenir about fog.' }])
  mkdirSync(file('mind'), { recursive: true })
  // A plan is made for the day, so nothing else wants the model tonight.
  writeFileSync(file('mind/state.json'), JSON.stringify(MindState.parse({ lastPlanDate: DAY })))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const long = 'I kept a souvenir about fog and it made me think about how the morning grew quiet. ' + 'More words follow here to make this long. '.repeat(12)
const answer = (text: string): SleepRewriteAnswer => ({
  diary: { title: 'A foggy day', paragraphs: [{ text, refs: [`${DAY}#1`] }] },
  slots: [{ title: 'Running jokes', text: 'The fog is my landlord.' }],
  beliefOps: [],
  wants: [{ id: null, kind: 'question', text: 'Why does the fog come back?', why: 'It keeps showing up.' }],
  page: null,
})
const mk = (outcome: () => BatchOutcome) => {
  const submitted: LlmRequest[] = []
  const llm: LlmClient = {
    async complete<T>() {
      return { parsed: null as T | null, stopReason: 'refusal', usage }
    },
    async submitBatch(req) {
      submitted.push(req)
      return 'b'
    },
    async fetchBatch() {
      return outcome()
    },
    async cancelBatch() {},
  }
  return { llm, submitted }
}
const deps = (llm: LlmClient, now: number) => ({ now: new Date(now), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })

describe('fitLogbook (decided 8.1)', () => {
  it('starts with Day N, sets a wrong number right and keeps a short entry whole', () => {
    expect(fitLogbook(['I made a thing.'], 4)).toEqual({ text: 'Day 4. I made a thing.', cut: false })
    expect(fitLogbook(['Day 9: I made a thing.'], 4).text).toBe('Day 4. I made a thing.')
    expect(fitLogbook(['day 4 - I made a thing.'], 4).text).toBe('Day 4. I made a thing.')
  })
  it('takes a spelled-out number as the opening too, and leaves other words after "Day" alone', () => {
    expect(fitLogbook(['Day three, I made a thing.'], 4).text).toBe('Day 4. I made a thing.')
    expect(fitLogbook(['Day twenty-one: I made a thing.'], 21).text).toBe('Day 21. I made a thing.')
    expect(fitLogbook(['Day broke over the fog.'], 4).text).toBe('Day 4. Day broke over the fog.')
    expect(fitLogbook(['Day 3rd of fog.'], 4).text).toBe('Day 4. Day 3rd of fog.')
  })
  it('cuts at 80 words, at a sentence end when that keeps half, else at a word', () => {
    const a = fitLogbook([long], 2)
    expect(a.cut).toBe(true)
    expect(a.text.split(/\s+/).length).toBeLessThanOrEqual(80)
    expect(a.text).toMatch(/[.…]$/)
    const b = fitLogbook(['word '.repeat(200)], 2)
    expect(b.text.split(/\s+/).length).toBeLessThanOrEqual(80)
    expect(b.text.endsWith('…')).toBe(true)
  })
  it('gives nothing for nothing', () => expect(fitLogbook(['  '], 1).text).toBe(''))
})

describe('the logbook in the sleep rewrite', () => {
  it('the prompt asks for the logbook only with a day number', () => {
    const base = { date: DAY, summary: '', stream: [], beliefs: [], wants: [] }
    expect(buildSleepUser(base)).toContain('up to 3 lines')
    const v5 = buildSleepUser({ ...base, logbookDay: 5 })
    expect(v5).toContain('starts with "Day 5"')
    expect(v5).toContain('at most 80 words')
    expect(v5).not.toContain('up to 3 lines')
  })


  /** The world as a switch and a day one leave it. */
  const setWorld = (o: { v5: boolean; dayOne?: boolean }) => {
    if (o.v5) writeFileSync(file('mind/config.json'), JSON.stringify({ v5: { on: true } }))
    else rmSync(file('mind/config.json'), { force: true })
    const f = { ...json('forkling.json') }
    delete f.dayOne
    writeFileSync(file('forkling.json'), JSON.stringify(o.dayOne === false || !o.v5 ? f : { ...f, dayOne: '2026-11-01' }))
  }
  /** Send the rewrite under one setting, and let it land under another. */
  const cycle = async (o: { submit: { v5: boolean; dayOne?: boolean }; apply: { v5: boolean; dayOne?: boolean }; parsed?: SleepRewriteAnswer }) => {
    let outcome: BatchOutcome = { status: 'pending' }
    const { llm, submitted } = mk(() => outcome)
    const night = window().bedMs + 10 * 60_000
    setWorld(o.submit)
    await runTick(dir, deps(llm, night))
    setWorld(o.apply)
    outcome = { status: 'done', parsed: o.parsed ?? answer(long), usage }
    const result = await runTick(dir, deps(llm, night + 6 * 60_000))
    return { submitted, text: readFileSync(file(`journal/${DAY}.md`), 'utf8'), parts: result.summary ?? '', state: MindState.parse(json('mind/state.json')) }
  }

  const run = async (v5: boolean) => {
    if (v5) {
      writeFileSync(file('mind/config.json'), JSON.stringify({ v5: { on: true } }))
      writeFileSync(file('forkling.json'), JSON.stringify({ ...json('forkling.json'), dayOne: '2026-11-01' }))
    }
    let outcome: BatchOutcome = { status: 'pending' }
    const { llm, submitted } = mk(() => outcome)
    const night = window().bedMs + 10 * 60_000
    await runTick(dir, deps(llm, night))
    outcome = { status: 'done', parsed: answer(long), usage }
    await runTick(dir, deps(llm, night + 6 * 60_000))
    return { submitted, text: readFileSync(file(`journal/${DAY}.md`), 'utf8') }
  }

  it('with v5 on, the entry is one paragraph of at most 80 words that starts "Day 3"', async () => {
    const { submitted, text } = await run(true)
    expect(submitted[0]!.user).toContain('starts with "Day 3"')
    const body = text.split('\n\n').slice(2).join(' ').trim()
    expect(body).toMatch(/^Day 3\. /)
    expect(body.split(/\s+/).length).toBeLessThanOrEqual(80)
  })
  it('with v5 off, the diary is as it was: at most 3 lines, no "Day N"', async () => {
    const five = { ...answer('x'), diary: { title: 'A foggy day', paragraphs: Array.from({ length: 5 }, (_, n) => ({ text: `Line ${n} about the fog.`, refs: [`${DAY}#1`] })) } }
    const { submitted, text, parts } = await cycle({ submit: { v5: false }, apply: { v5: false }, parsed: five })
    expect(submitted[0]!.user).toContain('up to 3 lines')
    expect(parts).toContain('wrote the diary')
    const body = text.split('\n\n').slice(2).filter((l) => l.trim())
    expect(body).toHaveLength(3)
    expect(body.join(' ')).not.toMatch(/\bDay \d/)
  })
  it('with v5 on but no dayOne, it asks for the v4 diary and keeps it', async () => {
    const { submitted, text, parts } = await cycle({ submit: { v5: true, dayOne: false }, apply: { v5: true, dayOne: false } })
    expect(submitted[0]!.user).toContain('up to 3 lines')
    expect(submitted[0]!.user).not.toContain('Day ')
    expect(parts).toContain('wrote the diary')
    expect(text).not.toMatch(/\bDay \d/)
  })
  it('keeps the day stored when the rewrite was sent, whatever the switch says when it lands', async () => {
    const on = await cycle({ submit: { v5: true }, apply: { v5: false } })
    expect(on.state.sleepRewrite).toBeNull()
    expect(on.text.split('\n\n').slice(2).join(' ')).toMatch(/^Day 3\. /)
    expect(on.parts).toContain('wrote the logbook')
  })
  it('a rewrite sent with v5 off stays a v4 diary when the switch is flipped on before it lands', async () => {
    const five = { ...answer('x'), diary: { title: 'T', paragraphs: Array.from({ length: 5 }, (_, n) => ({ text: `Line ${n} about the fog.`, refs: [`${DAY}#1`] })) } }
    const off = await cycle({ submit: { v5: false }, apply: { v5: true }, parsed: five })
    expect(off.parts).toContain('wrote the diary')
    expect(off.text.split('\n\n').slice(2).filter((l) => l.trim())).toHaveLength(3)
  })
  it('stores the day with the pending rewrite', async () => {
    let outcome: BatchOutcome = { status: 'pending' }
    const { llm } = mk(() => outcome)
    setWorld({ v5: true, dayOne: true })
    await runTick(dir, deps(llm, window().bedMs + 10 * 60_000))
    expect(MindState.parse(json('mind/state.json')).sleepRewrite).toMatchObject({ date: DAY, logbookDay: 3 })
    outcome = { status: 'pending' }
  })
})

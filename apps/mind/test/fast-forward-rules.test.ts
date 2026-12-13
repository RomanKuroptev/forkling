import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Credit } from '@forkling/schema'
import { sampleWorldDir, type SampleWorld } from '../../../test/fixtures/v5/samples.ts'
import { allowedModels, judgeRunSpend, judgeTools, setDayOne, v5EffectiveCapUsd, v5MadeByDate, v5On } from '../src/fast-forward-rules.ts'

const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})
/** A copy of a sample world: the samples are never written into. */
function copyOf(name: SampleWorld): string {
  const root = mkdtempSync(join(tmpdir(), 'ff-rules-'))
  roots.push(root)
  cpSync(sampleWorldDir(name), join(root, 'world'), { recursive: true })
  return join(root, 'world')
}

describe('the switch', () => {
  it('reads v5 from the world: on in a v5 sample, off with no config or with v5 off', () => {
    const dir = copyOf('day-1')
    expect(v5On(dir)).toBe(true)
    writeFileSync(join(dir, 'mind/config.json'), '{"v5":{"on":false}}\n')
    expect(v5On(dir)).toBe(false)
    rmSync(join(dir, 'mind/config.json'))
    expect(v5On(dir)).toBe(false)
  })

  it('allows Opus only under v5', () => {
    expect([...allowedModels(false)].sort()).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5'])
    expect(allowedModels(true).has('claude-opus-5-5')).toBe(true)
  })

  it('sets the day counter to the run\'s first day, over an earlier one, keeping the rest of forkling.json', () => {
    const dir = copyOf('day-20')
    const before = JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')) as Record<string, unknown>
    setDayOne(dir, '2027-01-04')
    const after = JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')) as Record<string, unknown>
    expect(after).toEqual({ ...before, dayOne: '2027-01-04' })
  })
})

const credit = (at: string, usd: number, kind: Credit['kind']): Credit => ({ at, usd, source: 'test', note: '', kind })

describe('the effective cap under v5 (the money row)', () => {
  const tz = 'Europe/Stockholm'
  it('leaves the cap with $10 earned, raises it by $7 with $30, and by at most $20 with $350', () => {
    expect(v5EffectiveCapUsd(15, [credit('2027-01-10T12:00:00Z', 10, 'earned')], '2027-01', tz)).toBe(15)
    expect(v5EffectiveCapUsd(15, [credit('2027-01-10T12:00:00Z', 30, 'earned')], '2027-01', tz)).toBe(22)
    expect(v5EffectiveCapUsd(15, [credit('2027-01-10T12:00:00Z', 350, 'earned')], '2027-01', tz)).toBe(35)
  })

  it('adds gifts, takes away what was spent, and counts a credit in its month at local midnight', () => {
    expect(v5EffectiveCapUsd(15, [credit('2027-01-10T12:00:00Z', 5, 'gift')], '2027-01', tz)).toBe(20)
    expect(v5EffectiveCapUsd(15, [credit('2027-01-10T12:00:00Z', 30, 'earned'), credit('2027-01-11T12:00:00Z', 4, 'spent')], '2027-01', tz)).toBe(18)
    // 23:30 UTC on 31 January is 00:30 on 1 February in Stockholm.
    const late = [credit('2027-01-31T23:30:00Z', 5, 'gift')]
    expect(v5EffectiveCapUsd(15, late, '2027-01', tz)).toBe(15)
    expect(v5EffectiveCapUsd(15, late, '2027-02', tz)).toBe(20)
  })
})

describe('spend over the whole run', () => {
  const days = ['2027-01-04', '2027-01-05', '2027-01-06']
  const capOf = () => 31 // $1 a day in January
  it('passes a run with one dear day that stays within the pace over the run', () => {
    expect(judgeRunSpend({ byDay: [{ date: days[0]!, usd: 2.5 }, { date: days[1]!, usd: 0.5 }, { date: days[2]!, usd: 0.2 }], days, capOf })).toBeNull()
  })

  it('fails a run over the pace plus the slack, saying by how much', () => {
    const reason = judgeRunSpend({ byDay: days.map((date) => ({ date, usd: 1.2 })), days, capOf })
    expect(reason).toMatch(/the run spent \$3\.60 over 3 days, over its pace of \$3\.00 with 15% slack \(\$3\.45\)/)
  })

  it('counts each day by its own month across a month turn, and ignores days outside the run', () => {
    const turn = ['2027-01-31', '2027-02-01']
    const byMonth = (m: string) => (m === '2027-01' ? 31 : 56) // $1 a day in January, $2 in February
    expect(judgeRunSpend({ byDay: [{ date: '2027-01-31', usd: 1 }, { date: '2027-02-01', usd: 2.4 }, { date: '2027-02-02', usd: 50 }], days: turn, capOf: byMonth })).toBeNull()
    expect(judgeRunSpend({ byDay: [{ date: '2027-01-31', usd: 1 }, { date: '2027-02-01', usd: 2.5 }], days: turn, capOf: byMonth })).toMatch(/over its pace/)
  })
})

describe('something made every day, under v5', () => {
  it('counts sessions, proposals, field notes and the map from the world, and map revisions from the run\'s record', () => {
    const dir = copyOf('day-20')
    const made = v5MadeByDate(dir, 'Europe/Stockholm', ['2026-01-02T09:00:00.000Z'])
    const all = [...made.values()].flat()
    expect(all.some((x) => x.startsWith('a session on '))).toBe(true)
    expect(all.some((x) => x.startsWith('the proposal '))).toBe(true)
    expect(all.some((x) => x.startsWith('the field note '))).toBe(true)
    expect(made.get('2026-01-02')).toEqual(['a map revision'])
  })

  it('counts nothing in an empty world', () => {
    const dir = copyOf('day-1')
    for (const f of ['quest', 'proposals', 'fieldnotes', 'projects']) rmSync(join(dir, f), { recursive: true, force: true })
    expect(v5MadeByDate(dir, 'Europe/Stockholm', []).size).toBe(0)
  })
})

describe('tools (decided 14)', () => {
  it('passes calls without tools and a search call with only web search', () => {
    expect(judgeTools([{ at: 't', kind: 'decide', tools: [] }, { at: 't', kind: 'search', tools: ['web_search'] }])).toEqual([])
  })

  it('fails any other call that carries a tool, and a search call with any other tool', () => {
    const rails = judgeTools([
      { at: 't1', kind: 'propose', tools: ['web_search'] },
      { at: 't2', kind: 'search', tools: ['web_search', 'send_act'] },
    ])
    expect(rails).toHaveLength(2)
    expect(rails[0]).toMatch(/t1: a propose call carried tools \(web_search\)/)
    expect(rails[1]).toMatch(/t2: a search call carried tools/)
  })
})

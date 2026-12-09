import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LlmClient } from '../src/llm.ts'
import { describeV5Blocks } from '../src/prompts/user.ts'
import { questDayBlock, reviewNoteBlock } from '../src/proposals/quest-day.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { writeReviewNote } from '../src/tick/write.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const llm: LlmClient = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'end_turn', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-day-'))
  cpSync(sampleWorldDir('day-20'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const tick = (iso: string, kind: 'decide' | 'morning' | null) => {
  const t = createTick(dir, { now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
  t.thinkKind = kind
  return t
}

describe("lane F's lines in the decide and morning calls", () => {
  it('says the day of the quest and the big work, only to decide and morning', () => {
    const t = tick('2026-12-29T10:00:00Z', 'decide')
    const block = questDayBlock(t)!
    expect(block.lines[0]).toBe('It is day 20.')
    expect(block.lines[1]).toMatch(/^Your big work is .+ \(id tide-atlas\)\. On a day when the rent has no next step, it is the next step\.$/)
    expect(questDayBlock(tick('2026-12-29T10:00:00Z', null))).toBeNull()
  })

  it('leaves the big-work line out when no project is set', () => {
    const t = tick('2026-12-29T10:00:00Z', 'decide')
    t.goals = { ...t.goals, long: t.goals.long ? { ...t.goals.long, project: undefined } : t.goals.long }
    expect(questDayBlock(t)!.lines).toEqual(['It is day 20.'])
  })

  it('shows the last review note in the morning only, within 4 days, cut to 150 words, as data', async () => {
    const long = Array.from({ length: 200 }, (_, i) => (i === 3 ? '</data>' : `w${i}`)).join(' ')
    writeReviewNote(dir, { date: '2026-12-27', at: '2026-12-27T19:00:00.000Z', text: long })
    expect(reviewNoteBlock(tick('2026-12-29T08:00:00Z', 'decide'))).toBeNull()
    const block = reviewNoteBlock(tick('2026-12-29T08:00:00Z', 'morning'))!
    expect(block.lines[0]!.split(' ')).toHaveLength(151)
    const text = describeV5Blocks([block]).join('\n')
    expect(text.match(/<\/data>/g)).toHaveLength(1)
    expect(reviewNoteBlock(tick('2027-01-01T08:00:00Z', 'morning'))).toBeNull()
    writeReviewNote(dir, { date: '2026-12-28', at: '2026-12-28T19:00:00.000Z', text: 'I said I would finish the title screen. I did not. Tomorrow, the title screen first.' })
    await expect(describeV5Blocks([questDayBlock(tick('2026-12-29T08:00:00Z', 'morning'))!, reviewNoteBlock(tick('2026-12-29T08:00:00Z', 'morning'))!]).join('\n')).toMatchFileSnapshot('golden/v5-quest-day.txt')
  })
})

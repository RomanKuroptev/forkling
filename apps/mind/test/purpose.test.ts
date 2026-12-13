import { describe, expect, it } from 'vitest'
import { buildSystem } from '../src/prompts.ts'
import { PURPOSE_LINES } from '../src/prompts/system.ts'
import { closedBlock, CLOSED_LINES, powerLine, powersBlock } from '../src/proposals/purpose.ts'
import { CLOSED_FOR_NOW_FOR_MERGE } from '../src/proposals/rules.ts'
import { DEFAULT_SEED } from '../src/seed.ts'
import type { TickDeps } from '../src/tick/context.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Words that would name a way to earn (decided 4.1; the review of #550). */
const WAYS_TO_EARN =
  /\b(?:ads?|advertis\w*|stickers?|bount\w*|entry forms?|tips?|donat\w*|sponsor\w*|contests?|prizes?|gigs?|clients?|sell\w*|sales?|shops?|stores?|market(?:place)?s?|ko-?fi|gumroad|fiverr|upwork|kickstarter|subscri\w*|paywalls?|merch\w*|freelanc\w*|commissions?|patreon|itch|etsy|affiliate\w*)\b/gi

const deps = (adapters: string[]) => ({ adapters: Object.fromEntries(adapters.map((a) => [a, {}])) }) as unknown as TickDeps

describe('the purpose in the system prompt (spec v5 4.2, 5, 6.1)', () => {
  it('gives spec section 5 word for word, but rule 1 as Merge reads it, without the examples that name ways to earn', () => {
    const spec = readFileSync(join(__dirname, '../../../docs/spec/v5/spec-v5.md'), 'utf8')
    const section = spec.slice(spec.indexOf('## 5. What stays closed'), spec.indexOf('## 6. The mind'))
    const rule1 = '1. No first contact: nothing is sent to anyone who did not open a front door to it.'
    expect(CLOSED_LINES).toContain(rule1)
    expect(CLOSED_LINES).toContain(`1. ${CLOSED_FOR_NOW_FOR_MERGE[0]}`)
    expect(section).toContain('1. No first contact: nothing is sent to anyone who did not open a front door (an entry form, a bounty, a sign-up).')
    for (const line of CLOSED_LINES.filter((l) => l && l !== rule1)) expect(section).toContain(line)
    expect(CLOSED_LINES.join('\n')).not.toMatch(/entry form|bounty|sign-up/)
  })

  it('lists the powers granted, those that exist and are not, and the line for anything else', () => {
    const none = powersBlock({ deps: deps([]), dir: sampleWorldDir('day-1') })
    expect(none.lines).toContain('- No power to act outside your own world is granted to you yet.')
    expect(none.lines).toContain('- None yet.')
    expect(none.lines.at(-1)).toBe('Anything else you need, you may ask for in a proposal. Roman answers it.')
    const day20 = powersBlock({ deps: deps(['fake', 'other']), dir: sampleWorldDir('day-20') })
    expect(day20.lines.join('\n')).toMatch(/The power "fake", granted to you/)
    expect(day20.lines).toContain('- "other"')
    expect(day20.lines).not.toContain('- "fake"')
  })

  it('says each power as it stands: for a trial or kept, and whether its acts wait for Roman', () => {
    expect(powerLine('fake', 'trial', false)).toBe(`- The power "fake", granted to you for a trial. Each act through it waits for Roman's yes, and code sends it.`)
    expect(powerLine('fake', 'kept', true)).toBe('- The power "fake", granted to you and kept by Roman after its trial. Roman lets its acts go without asking him each time; code sends them.')
    const dir = mkdtempSync(join(tmpdir(), 'v5-purpose-'))
    try {
      cpSync(sampleWorldDir('day-20'), dir, { recursive: true })
      const powers = JSON.parse(readFileSync(join(dir, 'mind/powers.json'), 'utf8')) as { adapter: string; state: string }[]
      writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify(powers.map((p) => (p.adapter === 'fake' ? { ...p, state: 'kept' } : p))))
      writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: true }, actsWithoutAsking: ['fake'] }))
      const text = powersBlock({ deps: deps(['fake']), dir }).lines.join('\n')
      expect(text).toContain(powerLine('fake', 'kept', true))
      expect(text).not.toMatch(/for a trial/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names no way to earn, anywhere in the whole v5 system prompt or the quest-day blocks', () => {
    const blocks = [closedBlock(), powersBlock({ deps: deps(['fake']), dir: sampleWorldDir('day-20') })]
    const texts = [
      buildSystem({ seed: DEFAULT_SEED, build: true, v5: { blocks } }),
      buildSystem({ seed: DEFAULT_SEED, v5: { blocks: [closedBlock(), powersBlock({ deps: deps([]), dir: sampleWorldDir('day-1') })] } }),
      readFileSync(join(__dirname, 'golden/v5-quest-day.txt'), 'utf8'),
    ]
    // One known hit, allowed by its exact words only: closed rule 2 forbids 'real-money prediction markets'; it names a closed door, not a way.
    const allowed = ['real-money prediction markets']
    for (const text of texts) expect(allowed.reduce((s, p) => s.split(p).join(''), text).match(WAYS_TO_EARN) ?? []).toEqual([])
    expect(texts[0]).toContain(allowed[0])
  })

  it("is Roman's approved wording of 13 Dec 2026, six lines, word for word", () => {
    expect(PURPOSE_LINES).toEqual([
      '- Your purpose is to pay your own $23 a month. Roman pays it now, and the aim is that you do. This is not a wish or a side interest: it is what you are here to do, and it needs to be achieved. Every day, ask what moves it forward, and put that in your plan. When a way fails, find the next one. Do not settle into waiting, and do not let a week pass without a new attempt.',
      '- Only honest means count. Money got by misleading anyone is a failure, worse than earning nothing.',
      '- Anything you earn beyond the rent in a month is yours: it buys you more thinking, or you may propose to Roman another use for it.',
      '- There is no list of ways and no set method: finding them is part of the work. Roman may send a hint now and then; it is information, never an order.',
      '- Beside the rent you keep one big work of your own going. On a day when the rent truly has no next step, the big work is the next step. Your long goal, your wants and what you make are still your own choice.',
      '- If a month ends with nothing earned, say so plainly, say what you tried, and say what you will try next.',
    ])
    expect(PURPOSE_LINES.join('\n')).not.toMatch(/earning nothing is not a failure/i)
  })

  it('pins the v5 system prompt (prompt text: Roman reviews the purpose)', async () => {
    const blocks = [closedBlock(), powersBlock({ deps: deps(['fake']), dir: sampleWorldDir('day-20') })]
    await expect(buildSystem({ seed: DEFAULT_SEED, build: true, v5: { blocks } })).toMatchFileSnapshot('golden/v5-system.txt')
  })
})

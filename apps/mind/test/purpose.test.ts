import { describe, expect, it } from 'vitest'
import { buildSystem } from '../src/prompts.ts'
import { closedBlock, CLOSED_LINES, powerLine, powersBlock } from '../src/proposals/purpose.ts'
import { DEFAULT_SEED } from '../src/seed.ts'
import type { TickDeps } from '../src/tick/context.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const deps = (adapters: string[]) => ({ adapters: Object.fromEntries(adapters.map((a) => [a, {}])) }) as unknown as TickDeps

describe('the purpose in the system prompt (spec v5 4.2, 5, 6.1)', () => {
  it('gives spec section 5 word for word', () => {
    const spec = readFileSync(join(__dirname, '../../../docs/spec/v5/spec-v5.md'), 'utf8')
    const section = spec.slice(spec.indexOf('## 5. What stays closed'), spec.indexOf('## 6. The mind'))
    for (const line of CLOSED_LINES.filter((l) => l)) expect(section).toContain(line)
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

  it('names no way to earn', () => {
    const text = [...closedBlock().lines, ...powersBlock({ deps: deps([]), dir: sampleWorldDir('day-1') }).lines].join('\n')
    expect(text).not.toMatch(/\b(ads?|advertis\w*|stickers?|bount(y|ies) hunting|freelanc\w*|commissions?|patreon|itch|etsy|affiliate|sell(ing)? )\b/i)
  })

  it('pins the v5 system prompt (prompt text: Roman reviews the purpose)', async () => {
    const blocks = [closedBlock(), powersBlock({ deps: deps(['fake']), dir: sampleWorldDir('day-20') })]
    await expect(buildSystem({ seed: DEFAULT_SEED, build: true, v5: { blocks } })).toMatchFileSnapshot('golden/v5-system.txt')
  })
})

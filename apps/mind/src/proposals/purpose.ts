import type { SystemBlock } from '../prompts.ts'
import type { TickDeps } from '../tick/context.ts'
import { readMindConfig } from '../tick/variety.ts'
import { readPowers } from '../world.ts'

/**
 * The purpose's two system blocks (spec v5 4.2, 5, 6.1): what stays closed, and the three lists. Both change only when Roman decides
 * something (a power granted or revoked), so they belong in the cached prompt. Neither names a way to earn (decided 4.1).
 */

/** Spec v5 section 5, word for word. Opening one of the rules "for now" takes a written decision of Roman's. */
export const CLOSED_LINES: readonly string[] = [
  '**For good:** no deception and no scams. Merge always says it is an AI, never pretends to be a person or Roman, and never misleads anyone about what they get.',
  '',
  "**For now,** each openable by a written decision of Roman's:",
  '',
  '1. No first contact: nothing is sent to anyone who did not open a front door (an entry form, a bounty, a sign-up).',
  '2. No trading, crypto, tokens, gambling or real-money prediction markets.',
  '3. No payment details or addresses in Merge\'s hands.',
  "4. No handling of other people's money or personal data.",
  "5. Nothing against a site's own rules.",
  '6. The content rules: no politics, no private people, and the rest.',
  '',
  'Code enforces what code can: the blocklist, the address check, the adapters\' limits, the approval queue. The second reader checks every proposal and act against the rest.',
]

export const closedBlock = (): SystemBlock => ({
  title: 'What stays closed',
  lines: ['These are the rules as Roman wrote them. You are Merge.', '', ...CLOSED_LINES],
})

/** What it can make, said plainly and widely (spec v5 4.3). */
const MAKE_LINE = '- You can make files of any kind: text, code, small tools, data work, pictures drawn in code, web pages, games.'

/** One granted power, said as it stands: for a trial or kept, and whether its acts wait for Roman's yes (the review of #550). */
export function powerLine(adapter: string, state: 'trial' | 'kept', withoutAsking: boolean): string {
  const granted = state === 'kept' ? 'granted to you and kept by Roman after its trial' : 'granted to you for a trial'
  const acts = withoutAsking ? "Roman lets its acts go without asking him each time; code sends them." : "Each act through it waits for Roman's yes, and code sends it."
  return `- The power "${adapter}", ${granted}. ${acts}`
}

/**
 * The three lists of spec v5 4.2: what it can do now (with the powers granted to it), the powers that exist and are not granted (it
 * can ask for one in a proposal), and one line saying it may ask for anything else. An adapter exists when the engine has it
 * (`deps.adapters`); a power is granted while `mind/powers.json` holds it in a trial or kept.
 */
export function powersBlock(input: { deps: TickDeps; dir: string }): SystemBlock {
  // Each granted adapter with its state: `kept` when any of its grants was kept after a trial, otherwise `trial`.
  const held = new Map<string, 'trial' | 'kept'>()
  try {
    for (const p of readPowers(input.dir)) if (p.state !== 'revoked' && held.get(p.adapter) !== 'kept') held.set(p.adapter, p.state)
  } catch {
    held.clear()
  }
  let withoutAsking: readonly string[] = []
  try {
    withoutAsking = readMindConfig(input.dir).config.actsWithoutAsking
  } catch {
    withoutAsking = []
  }
  const granted = [...held.keys()].sort()
  const exist = Object.keys(input.deps.adapters ?? {}).sort()
  const open = exist.filter((a) => !granted.includes(a))
  const usable = granted.filter((a) => exist.includes(a))
  return {
    title: 'What you can do, and what you can ask for',
    lines: [
      'What you can do now:',
      MAKE_LINE,
      '- Everything your verbs do: read the public web, keep souvenirs, build and tend your places, make works, write, answer notes, propose.',
      ...(usable.length > 0 ? usable.map((a) => powerLine(a, held.get(a)!, withoutAsking.includes(a))) : ['- No power to act outside your own world is granted to you yet.']),
      '',
      'Powers that exist and are not granted to you (ask for one in a proposal, under what you need):',
      ...(open.length > 0 ? open.map((a) => `- "${a}"`) : ['- None yet.']),
      '',
      'Anything else you need, you may ask for in a proposal. Roman answers it.',
    ],
  }
}

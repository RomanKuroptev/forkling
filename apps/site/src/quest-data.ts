import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Credits, MindConfig, parseProposal, ProposalCheck, ProposalId, questSummary, RENT_USD, type Credit, type Goals, type Proposal, type QuestSummary } from '@forkling/schema'

/**
 * What the v5 pages read from a world repo (spec v5 7, decided 10): the switch, the money, the proposals and their checks. Files only: no
 * network, no model. A file that is missing or does not read is never treated as empty: the page says what is not known yet.
 */

/** True only when `mind/config.json` reads and has `v5.on`. A missing or broken config is v5 off: the site of a v4 world is unchanged. */
export function v5On(world: string): boolean {
  try {
    const parsed = MindConfig.safeParse(JSON.parse(readFileSync(join(world, 'mind/config.json'), 'utf8')))
    return parsed.success && parsed.data.v5.on
  } catch {
    return false
  }
}

export interface SiteProposal {
  proposal: Proposal
  /** `proposals/<id>.check.json`, or null when there is none or it does not read. */
  check: ProposalCheck | null
}

export interface QuestData {
  /** The quest numbers, from the one function the server and the viewer also use (decided 10.1). */
  summary: QuestSummary
  /** The rent: what the forkling costs a month (`RENT_USD`, the number `questSummary` counts against). */
  rentUsd: number
  /** False when `brain/credits.json` is missing or does not read: what was earned is then not known, and the page says so. */
  moneyKnown: boolean
  /** Every proposal file that reads, newest first. */
  proposals: SiteProposal[]
  /** Proposal files that do not read (their names). They are never shown as a proposal and never counted. */
  unreadable: string[]
}

function readCredits(world: string): Credit[] | null {
  try {
    const parsed = Credits.safeParse(JSON.parse(readFileSync(join(world, 'brain/credits.json'), 'utf8')))
    return parsed.success ? parsed.data.credits : null
  } catch {
    return null
  }
}

function readCheck(world: string, id: string): ProposalCheck | null {
  try {
    const parsed = ProposalCheck.safeParse(JSON.parse(readFileSync(join(world, `proposals/${id}.check.json`), 'utf8')))
    return parsed.success && parsed.data.proposal === id ? parsed.data : null
  } catch {
    return null
  }
}

/** The proposals of a world. A file counts only when its name is exactly its id (decided 17.26). */
export function loadProposals(world: string): { proposals: SiteProposal[]; unreadable: string[] } {
  const folder = join(world, 'proposals')
  if (!existsSync(folder)) return { proposals: [], unreadable: [] }
  const proposals: SiteProposal[] = []
  const unreadable: string[] = []
  for (const f of readdirSync(folder).filter((x) => x.endsWith('.md')).sort()) {
    const id = f.slice(0, -3)
    let proposal: Proposal | null = null
    try {
      proposal = parseProposal(readFileSync(join(folder, f), 'utf8'))
    } catch {
      proposal = null
    }
    if (proposal && proposal.id === id && ProposalId.safeParse(id).success) proposals.push({ proposal, check: readCheck(world, id) })
    else unreadable.push(f)
  }
  proposals.sort((a, b) => b.proposal.createdAt.localeCompare(a.proposal.createdAt) || a.proposal.id.localeCompare(b.proposal.id))
  return { proposals, unreadable }
}

export function loadQuest(i: { world: string; forkling: { dayOne?: string | undefined; timezone: string }; goals: Pick<Goals, 'today' | 'now'>; projects: readonly { id: string; proposal?: string | null | undefined }[]; nowMs: number }): QuestData {
  const credits = readCredits(i.world)
  const { proposals, unreadable } = loadProposals(i.world)
  const summary = questSummary({ forkling: i.forkling, credits: credits ?? [], proposals: proposals.map((p) => p.proposal), projects: i.projects, goals: i.goals }, { ms: i.nowMs })
  return { summary, rentUsd: RENT_USD, moneyKnown: credits !== null, proposals, unreadable }
}

import type { z } from 'zod'
import { Act, Powers } from './acts.ts'
import { ProposalCheck, parseProposal } from './proposal.ts'
import { Audience, Hints, parseFieldNote, SearchDay, WaysMap } from './quest.ts'

/**
 * Which v5 world file must fit which shape, by its path (relative to the world's top, forward slashes). A JSON file names its
 * schema; a front-matter file names its parser. For checking a world folder (the sample worlds, the qa fixtures).
 */
export type V5FileRule = { test: RegExp; schema: z.ZodType; parse?: undefined } | { test: RegExp; parse: (text: string) => unknown | null; schema?: undefined }

export const V5_FILE_RULES: readonly V5FileRule[] = [
  { test: /^proposals\/[^/]+\.check\.json$/, schema: ProposalCheck },
  { test: /^proposals\/[^/]+\.md$/, parse: parseProposal },
  { test: /^acts\/[^/]+\.json$/, schema: Act },
  { test: /^quest\/ways\.json$/, schema: WaysMap },
  { test: /^fieldnotes\/[^/]+\.md$/, parse: parseFieldNote },
  { test: /^mind\/powers\.json$/, schema: Powers },
  { test: /^mind\/hints\.json$/, schema: Hints },
  { test: /^mind\/searches\/\d{4}-\d{2}-\d{2}\.json$/, schema: SearchDay },
  { test: /^mind\/audience\.json$/, schema: Audience },
]

/** The problems of one v5 file (empty when it fits, or when no rule names its path). */
export function v5FileIssues(rel: string, text: string): string[] {
  const rule = V5_FILE_RULES.find((r) => r.test.test(rel))
  if (!rule) return []
  if (rule.parse) return rule.parse(text) === null ? [`${rel}: does not fit its shape`] : []
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (e) {
    return [`${rel}: not JSON (${e instanceof Error ? e.message : String(e)})`]
  }
  const parsed = rule.schema!.safeParse(data)
  return parsed.success ? [] : [`${rel}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(top)'}: ${i.message}`).join('; ')}`]
}

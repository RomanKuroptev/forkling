import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { checkedRepo, createLabelArgs, labelPlanLines, missingLabels, REPO_LABELS } from './setup-labels.ts'

const USAGE = `usage: pnpm --filter @forkling/mind setup-labels --repo <owner/name> [--apply]

  --repo   the world's repo on GitHub, like RomanKuroptev/merge
  --apply  create the missing labels; without it they are only listed

Creates the ${REPO_LABELS.length} labels a v5 world needs, where they are missing: ${REPO_LABELS.map((l) => l.name).join(', ')}.
The server opens issues with the first four. The last five are the owner's answers, which the server can never set or create.
A label that is already there is left as it is. Needs the GitHub CLI (gh), logged in as someone who may write to the repo.`

const { values } = parseArgs({ options: { repo: { type: 'string' }, apply: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false } } })
if (values.help || !values.repo) {
  console.log(USAGE)
  process.exit(values.help ? 0 : 1)
}

const repo = checkedRepo(values.repo)
const gh = (args: string[]): string => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
// gh prints nothing at all for a repo with no labels (Merge's, on 15 December 2026); a failed call throws.
const out = gh(['label', 'list', '--repo', repo, '--json', 'name', '--limit', '1000']).trim()
const listed = (out ? JSON.parse(out) : []) as { name: string }[]
const existing = listed.map((l) => l.name)
if (values.apply) for (const label of missingLabels(existing)) gh(createLabelArgs(repo, label))
for (const line of labelPlanLines(repo, existing, values.apply)) console.log(line)

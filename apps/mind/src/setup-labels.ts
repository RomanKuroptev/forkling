import type { AnswerLabel, IssueKind } from './issues-types.ts'

/**
 * The nine labels a v5 world's repo needs (decided 2, 3.2; `docs/ops/v5-fresh-start.md`). The server opens issues with the first four
 * (`issues.ts`: a kind, or a pinned issue's name). The other five are Roman's answers: he sets them from his phone, and by design the
 * server can never set one, so it cannot create one either. A repo without them gives Roman nothing to tap.
 */
export interface RepoLabel {
  name: IssueKind | 'ledger' | 'hints' | AnswerLabel
  /** Six hex digits, as `gh label create --color` takes them. */
  color: string
  /** One line in plain words, at most 100 characters (GitHub's limit). */
  description: string
}

export const REPO_LABELS: readonly RepoLabel[] = [
  { name: 'proposal', color: '5319E7', description: 'Merge asks to try something. Answer with yes, no or later.' },
  { name: 'act', color: '1D76DB', description: 'Merge asks to send one thing during a trial. Answer with yes or no.' },
  { name: 'ledger', color: 'FBCA04', description: 'The money book. Roman writes earned, gift or spent in a comment.' },
  { name: 'hints', color: 'C5DEF5', description: 'Roman leaves a hint in a comment. Merge weighs it and answers.' },
  { name: 'yes', color: '0E8A16', description: 'Roman: go ahead.' },
  { name: 'no', color: 'B60205', description: 'Roman: do not do this.' },
  { name: 'later', color: 'D4C5F9', description: 'Roman: not now. Merge may ask again after 14 days.' },
  { name: 'kept', color: '006B75', description: 'Roman, after a trial: keep doing it.' },
  { name: 'dropped', color: '6A737D', description: 'Roman, after a trial: stop doing it.' },
]

/** The labels the repo lacks, in order. GitHub's label names ignore case, so "Yes" counts as `yes`. */
export function missingLabels(existing: readonly string[]): RepoLabel[] {
  const have = new Set(existing.map((name) => name.toLowerCase()))
  return REPO_LABELS.filter((label) => !have.has(label.name))
}

/** The `gh` arguments that create one label. */
export function createLabelArgs(repo: string, label: RepoLabel): string[] {
  return ['label', 'create', label.name, '--repo', repo, '--color', label.color, '--description', label.description]
}

/** `owner/name`, nothing else: it goes to `gh` as an argument. */
export function checkedRepo(repo: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(repo)) throw new Error(`the repo is owner/name, like RomanKuroptev/merge, not "${repo}"`)
  return repo
}

/** What the command prints. */
export function labelPlanLines(repo: string, existing: readonly string[], applied: boolean): string[] {
  const missing = missingLabels(existing)
  if (missing.length === 0) return [`${repo} has all ${REPO_LABELS.length} labels. Nothing to do.`]
  return [
    applied ? `Done. Created in ${repo}:` : `Dry run. ${repo} lacks ${missing.length} of ${REPO_LABELS.length} labels; this would create:`,
    ...missing.map((label) => `  ${label.name.padEnd(9)} #${label.color}  ${label.description}`),
    ...(applied ? [] : ['', 'Run again with --apply to create them.']),
  ]
}

import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Act, isRunningTrial, type ActState, type ActTarget, type AdapterId } from '@forkling/schema'
import { writeAct } from '../tick/write.ts'
import { readActs, readPowers, readProposals, V5_PATHS } from '../world.ts'
import { FRAME_LIMITS, type Adapters } from './adapter.ts'
import { outboxFiles, outboxHash } from './hash.ts'
import { isGrantedFor } from './powers.ts'

/** What a step's answer may carry (decided 5.1): the act Merge wants, before code has checked or written anything. */
export interface ActDraft {
  adapter: AdapterId
  targets: ActTarget[]
  /** Files of Merge's own work, as paths from the world's top. */
  files: string[]
  link: string | null
}

/** The folders an act may take files from: what Merge made. Never its mind, its money, its memory or anything hidden. */
export const ACT_FILE_ROOTS = ['projects/', 'works/', 'art/', 'fieldnotes/', 'notebook/'] as const

/** States of an act that is still on its way. Only one per trial at a time (decided 5.1). `unknown` is closed: it is never sent again. */
export const OPEN_ACT_STATES: ReadonlySet<ActState> = new Set(['drafted', 'waiting', 'approved', 'sending'])

/** Why a path may not go into an outbox, or null when it may. */
function fileProblem(dir: string, path: string): string | null {
  const parts = path.split('/')
  if (path.includes('\\') || path.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..' || p.startsWith('.'))) return `${path} is not a plain path inside the world`
  if (!ACT_FILE_ROOTS.some((root) => path.startsWith(root))) return `${path} is not something Merge made (only ${ACT_FILE_ROOTS.join(', ')})`
  const full = join(dir, path)
  if (!existsSync(full) || !statSync(full).isFile()) return `${path} is not a file`
  return null
}

const refused = (reason: string) => ({ ok: false as const, reason })

/**
 * Code's half of an act draft (decided 5.1 to 5.3): checks it, writes `acts/<id>.json` (state `drafted`) and copies the named files to
 * `outbox/<id>/` under the same paths, then hashes the outbox. Refused, with a plain reason and nothing written, when the proposal is not
 * a running trial, the adapter is not one of the engine's or is not granted for this trial, the trial already has an open act, a file is
 * not Merge's own work, or the act is over the frame's or the adapter's limits or fails the adapter's own check.
 */
export function draftAct(o: { dir: string; proposal: string; draft: ActDraft; adapters: Adapters; nowIso: string }): { ok: true; act: Act } | { ok: false; reason: string } {
  const { dir, draft } = o
  const proposal = readProposals(dir).find((p) => p.id === o.proposal)
  if (!proposal || !isRunningTrial(proposal.state)) return refused(`${o.proposal} is not a running trial`)
  const adapter = Object.hasOwn(o.adapters, draft.adapter) ? o.adapters[draft.adapter] : undefined
  if (!adapter) return refused(`there is no adapter called ${draft.adapter}`)
  if (!isGrantedFor(readPowers(dir), draft.adapter, proposal.id)) return refused(`${draft.adapter} is not granted for ${proposal.id}`)
  const acts = readActs(dir)
  const open = acts.find((a) => a.proposal === proposal.id && OPEN_ACT_STATES.has(a.state))
  if (open) return refused(`${proposal.id} already has an open act (${open.id})`)

  const maxTargets = Math.min(FRAME_LIMITS.maxTargets, adapter.limits.maxTargets)
  const maxFiles = Math.min(FRAME_LIMITS.maxFiles, adapter.limits.maxFiles)
  const maxBytes = Math.min(FRAME_LIMITS.maxBytes, adapter.limits.maxBytes)
  if (draft.targets.length < 1 || draft.targets.length > maxTargets) return refused(`an act goes to 1 to ${maxTargets} places`)
  if (draft.files.length > maxFiles) return refused(`an act carries at most ${maxFiles} files`)
  if (new Set(draft.files).size !== draft.files.length) return refused('a file is named twice')
  for (const f of draft.files) {
    const problem = fileProblem(dir, f)
    if (problem) return refused(problem)
  }
  const bytes = draft.files.reduce((n, f) => n + statSync(join(dir, f)).size, 0)
  if (bytes > maxBytes) return refused(`the files come to ${bytes} bytes, over ${maxBytes}`)

  const n = 1 + acts.filter((a) => a.proposal === proposal.id).reduce((max, a) => Math.max(max, Number(/-(\d+)$/.exec(a.id)?.[1] ?? 0)), 0)
  const id = `${proposal.id}-${n}`
  const shaped = Act.safeParse({ id, proposal: proposal.id, adapter: draft.adapter, targets: draft.targets, files: draft.files, link: draft.link, sha256: '0'.repeat(64), state: 'drafted', issue: null, results: [] })
  if (!shaped.success) return refused(`the act does not fit: ${shaped.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)

  const root = join(dir, V5_PATHS.outbox(id))
  rmSync(root, { recursive: true, force: true })
  for (const f of draft.files) {
    mkdirSync(dirname(join(root, f)), { recursive: true })
    copyFileSync(join(dir, f), join(root, f))
  }
  const act: Act = { ...shaped.data, sha256: outboxHash(dir, shaped.data) }
  // The adapter's own check, on the real bytes in the outbox. Refused, the outbox goes again and nothing is left behind.
  const check = adapter.check(act, outboxFiles(dir, act))
  if (check) {
    rmSync(root, { recursive: true, force: true })
    return refused(check)
  }
  writeAct(dir, act)
  return { ok: true, act }
}

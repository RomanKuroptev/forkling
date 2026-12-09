import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { Act, isRunningTrial, type ActState, type ActTarget, type AdapterId } from '@forkling/schema'
import { claimsHuman } from '../honesty.ts'
import { writeAct } from '../tick/write.ts'
import { readActs, readPowers, readProposals, V5_PATHS } from '../world.ts'
import { FRAME_LIMITS, v5OnIn, type Adapters } from './adapter.ts'
import { hashOf, outboxTopIsLink, readOutbox } from './hash.ts'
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

/** The text of a file, or null when it is not text (UTF-8 with no NUL). */
export function asText(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\u0000') ? null : text
  } catch {
    return null
  }
}

const isLink = (full: string): boolean | null => {
  try {
    return lstatSync(full).isSymbolicLink()
  } catch {
    return null
  }
}

/**
 * The bytes of a file Merge made, or why it may not go into an outbox. A plain path under `ACT_FILE_ROOTS`, no dot parts, and no link
 * anywhere on the way: every part is looked at with `lstat`, and the real path must stay inside the world (safety review of #527), so a
 * link to a key or to a file outside the world is never copied.
 */
function readMadeFile(dir: string, path: string): { ok: true; bytes: Buffer } | { ok: false; reason: string } {
  const parts = path.split('/')
  if (path.includes('\\') || path.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..' || p.startsWith('.'))) return { ok: false, reason: `${path} is not a plain path inside the world` }
  if (!ACT_FILE_ROOTS.some((root) => path.startsWith(root))) return { ok: false, reason: `${path} is not something Merge made (only ${ACT_FILE_ROOTS.join(', ')})` }
  let at = dir
  for (const part of parts) {
    at = join(at, part)
    const link = isLink(at)
    if (link === null) return { ok: false, reason: `${path} is not a file` }
    if (link) return { ok: false, reason: `${path} is or passes through a link` }
  }
  const full = join(dir, ...parts)
  if (!lstatSync(full).isFile()) return { ok: false, reason: `${path} is not a file` }
  const real = realpathSync(full)
  if (!real.startsWith(realpathSync(dir) + sep)) return { ok: false, reason: `${path} leads out of the world` }
  return { ok: true, bytes: readFileSync(full) }
}

const refused = (reason: string) => ({ ok: false as const, reason })

/**
 * Code's half of an act draft (decided 5.1 to 5.3): checks it, writes `acts/<id>.json` (state `drafted`) and the named files to
 * `outbox/<id>/` under the same paths, then hashes the outbox. Refused, with a plain reason and nothing written, when v5 is off, the
 * proposal is not a running trial, the adapter is not one of the engine's or is not granted for this trial, the trial already has an open
 * act, a file is not Merge's own work (or is a link), a text claims to be human, or the act is over the frame's or the adapter's limits or
 * fails the adapter's own check.
 */
export function draftAct(o: { dir: string; proposal: string; draft: ActDraft; adapters: Adapters; nowIso: string }): { ok: true; act: Act } | { ok: false; reason: string } {
  const { dir, draft } = o
  if (!v5OnIn(dir)) return refused('acts are off while v5 is off')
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
  const contents = new Map<string, Buffer>()
  for (const f of draft.files) {
    const read = readMadeFile(dir, f)
    if (!read.ok) return refused(read.reason)
    contents.set(f, read.bytes)
  }
  const bytes = [...contents.values()].reduce((n, b) => n + b.length, 0)
  if (bytes > maxBytes) return refused(`the files come to ${bytes} bytes, over ${maxBytes}`)
  // Honest by construction (CLAUDE.md, autonomy rule 6): nothing that goes out may claim a human life.
  if (draft.targets.some((t) => t.text !== null && claimsHuman(t.text))) return refused('a text claims to be human')
  for (const [f, b] of contents) {
    const text = asText(b)
    if (text !== null && claimsHuman(text)) return refused(`${f} claims to be human`)
  }

  const n = 1 + acts.filter((a) => a.proposal === proposal.id).reduce((max, a) => Math.max(max, Number(/-(\d+)$/.exec(a.id)?.[1] ?? 0)), 0)
  const id = `${proposal.id}-${n}`
  const shaped = Act.safeParse({ id, proposal: proposal.id, adapter: draft.adapter, targets: draft.targets, files: draft.files, link: draft.link, sha256: '0'.repeat(64), state: 'drafted', issue: null, results: [] })
  if (!shaped.success) return refused(`the act does not fit: ${shaped.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)

  const root = join(dir, V5_PATHS.outbox(id))
  if (outboxTopIsLink(dir) || isLink(root)) return refused('the outbox folder is a link')
  rmSync(root, { recursive: true, force: true })
  for (const [f, b] of contents) {
    mkdirSync(dirname(join(root, f)), { recursive: true })
    writeFileSync(join(root, f), b)
  }
  const read = readOutbox(dir, shaped.data)
  const check = read.ok ? adapter.check(shaped.data, read.snapshot.files) : read.reason
  if (!read.ok || check) {
    rmSync(root, { recursive: true, force: true })
    return refused(check ?? 'the outbox could not be read')
  }
  const act: Act = { ...shaped.data, sha256: hashOf(shaped.data, read.snapshot) }
  writeAct(dir, act)
  return { ok: true, act }
}

import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { Act, isRunningTrial, type ActState, type ActTarget, type AdapterId } from '@forkling/schema'
import { claimsHuman } from '../honesty.ts'
import { writeAct } from '../tick/write.ts'
import { readActs, readPowers, readProposalsChecked, V5_PATHS } from '../world.ts'
import { FRAME_LIMITS, v5OnIn, type Adapters } from './adapter.ts'
import { hashOf, outboxTopIsLink, readOutbox } from './hash.ts'
import { BACKSTOP_DAYS, datesTrusted, isGrantedFor, pastBackstop, todayIn } from './powers.ts'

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
 * link to a key or to a file outside the world is never copied. A file with more than one name (a hard link) is refused, its size is
 * checked before it is read, and it is opened without following a link and must be the very file that was checked (same device, inode
 * and size), so it cannot be swapped between the check and the read.
 */
export function readMadeFile(dir: string, path: string, maxBytes: number): { ok: true; bytes: Buffer } | { ok: false; reason: string } {
  const parts = path.split('/')
  const where = madePathProblem(path)
  if (where === 'not plain') return { ok: false, reason: `${path} is not a plain path inside the world` }
  if (where === 'not made') return { ok: false, reason: `${path} is not something Merge made (only ${ACT_FILE_ROOTS.join(', ')})` }
  let at = dir
  for (const part of parts) {
    at = join(at, part)
    const link = isLink(at)
    if (link === null) return { ok: false, reason: `${path} is not a file` }
    if (link) return { ok: false, reason: `${path} is or passes through a link` }
  }
  const full = join(dir, ...parts)
  const checked = lstatSync(full)
  if (!checked.isFile()) return { ok: false, reason: `${path} is not a file` }
  if (checked.nlink > 1) return { ok: false, reason: `${path} has more than one name (a hard link)` }
  if (checked.size > maxBytes) return { ok: false, reason: `${path} is ${checked.size} bytes, over ${maxBytes}` }
  const real = realpathSync(full)
  if (!real.startsWith(realpathSync(dir) + sep)) return { ok: false, reason: `${path} leads out of the world` }
  const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.dev !== checked.dev || opened.ino !== checked.ino || opened.size !== checked.size || opened.nlink > 1) return { ok: false, reason: `${path} changed while it was read` }
    const bytes = Buffer.alloc(opened.size)
    let read = 0
    while (read < bytes.length) {
      const n = readSync(fd, bytes, read, bytes.length - read, read)
      if (n === 0) break
      read += n
    }
    if (read !== bytes.length) return { ok: false, reason: `${path} changed while it was read` }
    return { ok: true, bytes }
  } finally {
    closeSync(fd)
  }
}

/**
 * The path rule of a file an act may carry, before anything touches the disk: a plain path (no backslash, no leading slash, no empty,
 * dot or dot-dot part, no hidden part) under `ACT_FILE_ROOTS`. Null when it may be looked at. `readMadeFile` and lane B's draft checks
 * (`proposals/actdraft.ts`) both use it.
 */
export function madePathProblem(path: string): 'not plain' | 'not made' | null {
  const parts = path.split('/')
  if (path.includes('\\') || path.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..' || p.startsWith('.'))) return 'not plain'
  if (!ACT_FILE_ROOTS.some((root) => path.startsWith(root))) return 'not made'
  return null
}

/** Decodes the entities a page may use to spell words: `&#73;`, `&#x49;` and the common named ones. */
function decodeEntities(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"' }
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole
    }
    return named[code.toLowerCase()] ?? whole
  })
}

/**
 * Whether a text claims to be human (autonomy rule 6), read as written and as a reader would see it: tags taken out (so `I am a
 * <b>human</b>` is caught) and entities decoded (so `I am a &#104;uman` is caught).
 */
export function textClaimsHuman(text: string): boolean {
  if (claimsHuman(text)) return true
  const seen = decodeEntities(text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]*>/g, ''))
  return claimsHuman(seen) || claimsHuman(seen.replace(/\s+/g, ' '))
}

/** Whether bytes look like UTF-16 text (a byte-order mark, or a NUL in every other byte): text the honesty check cannot read as UTF-8. */
export function looksUtf16(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) return true
  if (bytes.length < 4) return false
  let even = 0
  let odd = 0
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0) i % 2 === 0 ? even++ : odd++
  const half = bytes.length / 2
  return odd >= half * 0.6 || even >= half * 0.6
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
  const { proposals, unreadable, blind } = readProposalsChecked(dir)
  if (blind) return refused('a file in proposals/ cannot be opened just now')
  const today = todayIn(dir, o.nowIso)
  if (today === null) return refused('forkling.json does not name a time zone that works')
  const proposal = proposals.find((p) => p.id === o.proposal)
  if ((!proposal && unreadable.includes(o.proposal)) || (proposal && !datesTrusted(proposal, today))) return refused(`proposals/${o.proposal}.md cannot be read just now`)
  if (!proposal || !isRunningTrial(proposal.state)) return refused(`${o.proposal} is not a running trial`)
  if (pastBackstop(proposal, today)) return refused(`${o.proposal}'s trial ended more than ${BACKSTOP_DAYS} days ago`)
  const adapter = Object.hasOwn(o.adapters, draft.adapter) ? o.adapters[draft.adapter] : undefined
  if (!adapter) return refused(`there is no adapter called ${draft.adapter}`)
  if (!isGrantedFor(readPowers(dir), draft.adapter, proposal.id) || !(proposal.granted ?? []).includes(draft.adapter)) return refused(`${draft.adapter} is not granted for ${proposal.id}`)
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
    const read = readMadeFile(dir, f, maxBytes)
    if (!read.ok) return refused(read.reason)
    contents.set(f, read.bytes)
  }
  const bytes = [...contents.values()].reduce((n, b) => n + b.length, 0)
  if (bytes > maxBytes) return refused(`the files come to ${bytes} bytes, over ${maxBytes}`)
  // Honest by construction (CLAUDE.md, autonomy rule 6): nothing that goes out may claim a human life.
  if (draft.targets.some((t) => t.text !== null && textClaimsHuman(t.text))) return refused('a text claims to be human')
  for (const [f, b] of contents) {
    if (!adapter.binaryFiles && looksUtf16(b)) return refused(`${f} is text in an encoding the honesty check cannot read (UTF-16)`)
    const text = asText(b)
    if (text !== null && textClaimsHuman(text)) return refused(`${f} claims to be human`)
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

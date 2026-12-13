import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sendableOf, type Act, type SendableAct } from '@forkling/schema'
import { V5_PATHS } from '../world.ts'
import type { OutboxFile } from './adapter.ts'

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

/**
 * The outbox as read once (safety review of #527, #530): the act's files with their bytes, in the act's order, and every file in
 * `outbox/<id>/` with the hash of its bytes. The same snapshot is hashed and handed to the adapter, so what is sent is what was hashed.
 */
export interface OutboxSnapshot {
  files: OutboxFile[]
  listing: { path: string; sha256: string }[]
}

/** Whether `outbox/` itself is a link (writing or reading through it could reach outside the world). */
export function outboxTopIsLink(dir: string): boolean {
  try {
    return lstatSync(join(dir, 'outbox')).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Reads `outbox/<id>/` once. Refused when the folder or anything in it is a link (a link could point at a key or a file outside the
 * world), when anything in it is not a plain file or folder, or when a file the act lists is missing.
 */
export function readOutbox(dir: string, act: Pick<Act, 'id' | 'files'>): { ok: true; snapshot: OutboxSnapshot } | { ok: false; reason: string } {
  const root = join(dir, V5_PATHS.outbox(act.id))
  if (outboxTopIsLink(dir)) return { ok: false, reason: 'the outbox folder is a link' }
  if (!existsSync(root)) return act.files.length === 0 ? { ok: true, snapshot: { files: [], listing: [] } } : { ok: false, reason: 'the outbox is missing' }
  if (lstatSync(root).isSymbolicLink() || !lstatSync(root).isDirectory()) return { ok: false, reason: 'the outbox folder is a link' }
  const bytes = new Map<string, Buffer>()
  let problem: string | null = null
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) problem ??= 'the outbox holds a link'
      else if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) bytes.set(path, readFileSync(join(root, path)))
      else problem ??= 'the outbox holds something that is not a file'
    }
  }
  walk('')
  if (problem) return { ok: false, reason: problem }
  const missing = act.files.find((f) => !bytes.has(f))
  if (missing) return { ok: false, reason: 'a file is missing from the outbox' }
  const listing = [...bytes.keys()].sort().map((path) => ({ path, sha256: sha256(bytes.get(path)!) }))
  return { ok: true, snapshot: { files: act.files.map((path) => ({ path, bytes: new Uint8Array(bytes.get(path)!) })), listing } }
}

/**
 * The hash of what would be sent (decided 5.3): every field the adapter is given (`sendableOf`: id, proposal, adapter, places with their
 * texts, files, link) and every file in the outbox folder with the hash of its bytes, listed or not. State and bookkeeping are not in it.
 */
export function hashOf(act: SendableAct, snapshot: Pick<OutboxSnapshot, 'listing'>): string {
  return sha256(JSON.stringify({ act: sendableOf(act), listing: snapshot.listing }))
}

/** The outbox's hash as it is on disk now, or null when the outbox cannot be read safely (a link, a missing file). */
export function outboxHash(dir: string, act: SendableAct): string | null {
  const read = readOutbox(dir, act)
  return read.ok ? hashOf(act, read.snapshot) : null
}

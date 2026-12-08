import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Act } from '@forkling/schema'
import { V5_PATHS } from '../world.ts'
import type { OutboxFile } from './adapter.ts'

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

/** Every file under `outbox/<id>/`, as paths inside it, sorted. Files the act does not list count too, so nothing rides along unseen. */
function outboxPaths(dir: string, id: string): string[] {
  const root = join(dir, V5_PATHS.outbox(id))
  if (!existsSync(root)) return []
  const out: string[] = []
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path)
      else out.push(path)
    }
  }
  walk('')
  return out.sort()
}

/** The act's files with their bytes, as the adapter gets them. A file the act lists that is missing is left out (the hash says so). */
export function outboxFiles(dir: string, act: Pick<Act, 'id' | 'files'>): OutboxFile[] {
  const root = join(dir, V5_PATHS.outbox(act.id))
  return act.files.filter((f) => existsSync(join(root, f))).map((path) => ({ path, bytes: readFileSync(join(root, path)) }))
}

/**
 * The hash of what would be sent (decided 5.3): the adapter, the places with their texts, the link, the list of files the act names, and
 * every file in `outbox/<id>/` with the hash of its bytes. The act's state, issue and results are not in it. The issue shows this hash;
 * code sends only while the outbox still has it.
 */
export function outboxHash(dir: string, act: Pick<Act, 'id' | 'adapter' | 'targets' | 'link' | 'files'>): string {
  const root = join(dir, V5_PATHS.outbox(act.id))
  const files = outboxPaths(dir, act.id).map((path) => ({ path, sha256: sha256(readFileSync(join(root, path))) }))
  const canonical = { adapter: act.adapter, targets: act.targets.map((t) => ({ place: t.place, text: t.text })), link: act.link, listed: act.files, files }
  return sha256(JSON.stringify(canonical))
}

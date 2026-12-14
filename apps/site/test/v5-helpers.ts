import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { sampleClock, sampleWorldDir, type SampleWorld } from '../../../test/fixtures/v5/samples.ts'
import { renderSite, type RenderOptions } from '../src/render.ts'

/** The v5 sample worlds (test/fixtures/v5, built by lane S from the engine's own shapes) as worlds a test may change: a copy in a temp folder. */
export function copyOfSample(name: SampleWorld): string {
  const world = mkdtempSync(join(tmpdir(), `v5-${name}-world-`))
  cpSync(sampleWorldDir(name), world, { recursive: true })
  return world
}

export const put = (world: string, rel: string, content: unknown): void => {
  mkdirSync(dirname(join(world, rel)), { recursive: true })
  writeFileSync(join(world, rel), typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`)
}

export const readJsonFile = (world: string, rel: string): Record<string, unknown> => JSON.parse(readFileSync(join(world, rel), 'utf8')) as Record<string, unknown>

/** Renders a world at its sample's clock into a new folder and returns the folder. No 3D world, no history, no network. */
export function renderAt(world: string, name: SampleWorld, opts: RenderOptions = {}): string {
  const out = mkdtempSync(join(tmpdir(), `v5-${name}-out-`))
  renderSite(world, out, { now: new Date(sampleClock(name)), gitLog: () => '', viewer: false, ...opts })
  return out
}

export const page = (out: string, rel: string): string => readFileSync(join(out, rel), 'utf8')

/** Every file under a folder, as paths from it with forward slashes, sorted. */
export function filesUnder(dir: string): string[] {
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
  return walk(dir)
    .map((f) => relative(dir, f).replaceAll('\\', '/'))
    .sort()
}

/** The inside of the window with this id, up to the next window or the end of the desk. */
export function windowOf(html: string, id: string): string {
  const at = html.indexOf(`id="${id}"`)
  if (at < 0) return ''
  const from = html.lastIndexOf('<section', at)
  const end = html.indexOf('</section>', at)
  return html.slice(from, end)
}

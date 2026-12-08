/**
 * The three v5 sample worlds (decided 13.4), for tests in any package: day 1 (empty), day 7 (one trial, one waiting proposal, a map
 * with dropped ways) and day 20 (two trials, five proposals in mixed states, a field note, the big work, $31 earned, two hints with
 * answers). Each is `test/fixtures/v5/<name>/` with `world/` (a whole world folder, built on the template), `now.json` (what the
 * server would serve at the sample's clock) and `sample.json` (the clock and a line about it).
 *
 * Node only (it reads files). Import it by its path, as the viewer's tests import the qa fixture worlds:
 * `import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'` from `apps/<app>/test/`.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NowJson } from '../../../packages/schema/src/index.ts'

export const SAMPLE_WORLDS = ['day-1', 'day-7', 'day-20'] as const
export type SampleWorld = (typeof SAMPLE_WORLDS)[number]

/** `test/fixtures/v5/`. */
export const samplesRoot = (): string => dirname(fileURLToPath(import.meta.url))
/** The world folder of a sample: read it as a world repo. Never write into it; copy it first. */
export const sampleWorldDir = (name: SampleWorld): string => join(samplesRoot(), name, 'world')
/** The sample's `now.json`, parsed. */
export const sampleNow = (name: SampleWorld): NowJson => NowJson.parse(JSON.parse(readFileSync(join(samplesRoot(), name, 'now.json'), 'utf8')))
/** The sample's clock: the moment its world and `now.json` describe, as an ISO time. */
export const sampleClock = (name: SampleWorld): string => (JSON.parse(readFileSync(join(samplesRoot(), name, 'sample.json'), 'utf8')) as { clock: string }).clock

import type { Browser } from 'playwright'
import { PNG } from 'pngjs'
import { DOOR_HALF, placeCentre, toLandPlace } from '@forkling/sim'
import type { Place } from '@forkling/schema'
import type { CheckResult } from '../report/finding.ts'
import { openWorld } from './open.ts'

/**
 * A head-on view of a wall from the closest the visitor can stand must show structure, not one flat colour (the pink wall:
 * `docs/review/img/world-pink-wall.png`, found on a phone). Structure is at least this many lines (seams, edges, frames) across
 * the middle of the picture.
 */
export const MIN_LINES = 2
/** A column or row whose mean light is this far (0 to 255) from the middle value of its kind belongs to a line. */
const LINE_STEP = 4
/** The part of the picture that is looked at: the full width, between the top bar and the controls of a phone (shares of its height). */
const BAND = { top: 0.08, bottom: 0.74 } as const

const lum = (p: PNG, x: number, y: number) => {
  const i = (y * p.width + x) * 4
  return 0.2126 * p.data[i]! + 0.7152 * p.data[i + 1]! + 0.0722 * p.data[i + 2]!
}

/** The number of separate runs of values that stand off from the median by `LINE_STEP`. */
function runsOff(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted[Math.floor(sorted.length / 2)] ?? 0
  let runs = 0
  let inRun = false
  for (const v of values) {
    const off = Math.abs(v - mid) >= LINE_STEP
    if (off && !inRun) runs++
    inRun = off
  }
  return runs
}

/** How many lines (vertical seams and horizontal ones) the picture shows in its middle band. A flat wall has none. */
export function lineCount(p: PNG): number {
  const y0 = Math.floor(p.height * BAND.top)
  const y1 = Math.floor(p.height * BAND.bottom)
  const cols: number[] = []
  for (let x = 0; x < p.width; x++) {
    let sum = 0
    for (let y = y0; y < y1; y++) sum += lum(p, x, y)
    cols.push(sum / (y1 - y0))
  }
  const rows: number[] = []
  for (let y = y0; y < y1; y++) {
    let sum = 0
    for (let x = 0; x < p.width; x++) sum += lum(p, x, y)
    rows.push(sum / p.width)
  }
  return runsOff(cols) + runsOff(rows)
}

/** The finding for one picture of a head-on wall: none when it shows structure. */
export function flatWallFindings(lines: number, where: { fixture: string; place: string; shot: string }): CheckResult[] {
  if (lines >= MIN_LINES) return []
  return [
    {
      id: 'world.flat-wall',
      fingerprint: `world.flat-wall|${where.fixture}|${where.place}`,
      severity: 'major',
      title: `On a phone, walking into the wall of ${where.place} fills the screen with one colour`,
      what: `Standing head-on at the closest to the wall of ${where.place} on a 390x844 phone, the picture shows ${lines} lines (${where.shot}); at least ${MIN_LINES} are needed for most positions.`,
      causes: 'The wall has no surface cue (WALL_SEAM in the viewer theme), so close up it is one colour and the visitor cannot tell what happened.',
      evidence: [],
      fixKind: 'look',
      fixture: where.fixture,
      where: 'apps/viewer/src/world/Places.tsx',
    },
  ]
}

/**
 * Where a visitor stops at a place's front wall, head-on, at the closest the capsule goes: beside the door, a few places along the
 * wall (a window pane is flat on purpose, so one position on a window is not a finding), heading 180 (looks along -z).
 */
export function wallStops(place: Place, capsule: number): { x: number; z: number; yaw: number }[] {
  const [px, pz] = placeCentre(toLandPlace(place))
  const [fw, fd] = place.exterior.footprint
  const reach = fw / 2 - 0.8
  const door = DOOR_HALF + capsule + 0.2
  const along = [door + 0.3, door + 1.6, door + 3, door + 4.4].filter((d) => d <= reach)
  return along.flatMap((d) => [px + d, px - d]).map((x) => ({ x, z: pz + fd / 2 + capsule + 0.1, yaw: 180 }))
}

/** More than this share of the positions along a wall with a flat picture is a finding (a window pane is flat, a wall is not). */
export const FLAT_POSITIONS = 0.5

/** For the first place of a world, phone pictures of the visitor stopped at its front wall, head-on; most must show structure (lines). */
export async function flatWallChecks(browser: Browser, url: string, opts: { fixture: string; now: string; places: readonly Place[]; capsule: number }): Promise<CheckResult[]> {
  const place = opts.places.find((p) => p.exterior.footprint[0] >= 8)
  if (!place) return []
  const stops = wallStops(place, opts.capsule).slice(0, 4)
  let flat = 0
  let fewest = Infinity
  for (const at of stops) {
    const page = await openWorld(browser, url, { now: opts.now, phone: true, query: { stand: `${at.x},${at.z},${at.yaw}` } })
    try {
      await page.evaluate(() => (globalThis as unknown as { __qa: { step(ms: number): Promise<void> } }).__qa.step(500))
      const lines = lineCount(PNG.sync.read(await page.screenshot({ timeout: 120_000 })))
      if (lines < MIN_LINES) flat++
      fewest = Math.min(fewest, lines)
    } finally {
      await page.close()
    }
  }
  if (stops.length === 0 || flat / stops.length <= FLAT_POSITIONS) return []
  return flatWallFindings(fewest, { fixture: opts.fixture, place: place.id, shot: `${flat} of ${stops.length} positions along its front wall` })
}

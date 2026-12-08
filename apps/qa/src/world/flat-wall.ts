import type { Browser } from 'playwright'
import { PNG } from 'pngjs'
import { DOOR_HALF, placeCentre, toLandPlace } from '@forkling/sim'
import type { Place } from '@forkling/schema'
import type { CheckResult } from '../report/finding.ts'
import { openWorld } from './open.ts'

/**
 * A head-on view of a wall from the closest the visitor can stand must show structure, not one flat colour (the pink wall:
 * `docs/review/img/world-pink-wall.png`, found on a phone). A picture has no more than this share of its pixels in one colour.
 */
export const FLAT_WALL_SHARE = 0.6
/** Colours are grouped in steps of this many levels per channel, so a little shading counts as the same colour. */
const STEP = 24

/** The largest share of the picture that is one colour (grouped in steps of `STEP` levels per channel). */
export function flatShare(p: PNG): number {
  const counts = new Map<number, number>()
  let best = 0
  for (let i = 0; i < p.data.length; i += 4) {
    const key = ((p.data[i]! / STEP) | 0) * 10000 + ((p.data[i + 1]! / STEP) | 0) * 100 + ((p.data[i + 2]! / STEP) | 0)
    const n = (counts.get(key) ?? 0) + 1
    counts.set(key, n)
    if (n > best) best = n
  }
  return best / (p.width * p.height)
}

/** The finding for one picture of a walk into a wall, or none when it is not too flat. */
export function flatWallFindings(share: number, where: { fixture: string; place: string; shot: string }): CheckResult[] {
  if (share <= FLAT_WALL_SHARE) return []
  return [
    {
      id: 'world.flat-wall',
      fingerprint: `world.flat-wall|${where.fixture}|${where.place}`,
      severity: 'major',
      title: `On a phone, walking into the wall of ${where.place} fills the screen with one colour`,
      what: `Standing head-on at the closest to the wall of ${where.place} on a 390x844 phone, up to ${(share * 100).toFixed(0)}% of the picture is one flat colour (${where.shot}); at most ${FLAT_WALL_SHARE * 100}% is allowed for most positions.`,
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

/** More than this share of the positions along a wall with a flat picture is a finding (windows are flat, a wall is not). */
export const FLAT_POSITIONS = 0.5

/** For the first place of a world, phone pictures of the visitor stopped at its front wall, head-on; most must show structure. */
export async function flatWallChecks(browser: Browser, url: string, opts: { fixture: string; now: string; places: readonly Place[]; capsule: number }): Promise<CheckResult[]> {
  const place = opts.places.find((p) => p.exterior.footprint[0] >= 8)
  if (!place) return []
  const stops = wallStops(place, opts.capsule).slice(0, 4)
  let flat = 0
  let worst = 0
  for (const at of stops) {
    const page = await openWorld(browser, url, { now: opts.now, phone: true, query: { stand: `${at.x},${at.z},${at.yaw}` } })
    try {
      await page.evaluate(() => (globalThis as unknown as { __qa: { step(ms: number): Promise<void> } }).__qa.step(500))
      const share = flatShare(PNG.sync.read(await page.screenshot({ timeout: 120_000 })))
      if (share > FLAT_WALL_SHARE) flat++
      worst = Math.max(worst, share)
    } finally {
      await page.close()
    }
  }
  if (stops.length === 0 || flat / stops.length <= FLAT_POSITIONS) return []
  return flatWallFindings(worst, { fixture: opts.fixture, place: place.id, shot: `${flat} of ${stops.length} positions along its front wall` })
}

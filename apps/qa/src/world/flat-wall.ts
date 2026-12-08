import type { Browser } from 'playwright'
import { PNG } from 'pngjs'
import { placeCentre, toLandPlace } from '@forkling/sim'
import type { Place } from '@forkling/schema'
import type { CheckResult } from '../report/finding.ts'
import { openWorld } from './open.ts'

/**
 * A walk into a wall must not fill the screen with one flat colour (the pink wall: `docs/review/img/world-pink-wall.png`, found on a
 * phone). The picture the visitor sees when the capsule stops at a wall (`apps/viewer/src/player/body.ts`) must have no more than this
 * share of its pixels in one colour.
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
      what: `At the wall of ${where.place}, ${(share * 100).toFixed(0)}% of a 390x844 picture is one flat colour; at most ${FLAT_WALL_SHARE * 100}% is allowed. Picture: ${where.shot}.`,
      causes: 'The camera is so close to the wall that it sees nothing else, and the visitor cannot tell what happened.',
      evidence: [],
      fixKind: 'look',
      fixture: where.fixture,
      where: 'apps/viewer/src/player/body.ts',
    },
  ]
}

/** Where a visitor stops at a place's front wall, beside the door, and the heading that faces it (degrees; 180 looks along -z). */
export function wallStop(place: Place, capsule: number): { x: number; z: number; yaw: number } {
  const [px, pz] = placeCentre(toLandPlace(place))
  const [fw, fd] = place.exterior.footprint
  return { x: px + fw / 4 + 0.5, z: pz + fd / 2 + capsule + 0.1, yaw: 180 }
}

/** For up to three places, a phone picture of the visitor stopped at the front wall; each must not be one flat colour. */
export async function flatWallChecks(browser: Browser, url: string, opts: { fixture: string; now: string; places: readonly Place[]; capsule: number }): Promise<CheckResult[]> {
  const out: CheckResult[] = []
  for (const place of opts.places.slice(0, 3)) {
    const at = wallStop(place, opts.capsule)
    const page = await openWorld(browser, url, { now: opts.now, phone: true, query: { stand: `${at.x},${at.z},${at.yaw}` } })
    try {
      await page.evaluate(() => (globalThis as unknown as { __qa: { step(ms: number): Promise<void> } }).__qa.step(500))
      const png = PNG.sync.read(await page.screenshot({ timeout: 120_000 }))
      out.push(...flatWallFindings(flatShare(png), { fixture: opts.fixture, place: place.id, shot: `${opts.fixture}-${place.id}-wall.png` }))
    } finally {
      await page.close()
    }
  }
  return out
}

import { describe, expect, it } from 'vitest'
import { Place } from '@forkling/schema'
import { kit } from '@forkling/schema/kit'
import { DOOR_HALF, WALL, createLand, placeCentre, toLandPlace } from '@forkling/sim'
import { FIXTURE_NOW, makeFixtureWorld } from '@forkling/sim/fixture'
import { compose, multiply } from '../src/world/matrix.ts'
import { OUTER_FACE, buildingModel, partKey, windowLayout } from '../src/world/building.ts'
import { SIGN_OUT, signSpot } from '../src/world/exhibitGeometry.ts'
import { partInDoorway } from '../src/world/doorway.ts'
import { MODEL_LIMITS, SHAPES, SHAPE_TRIANGLES, exteriorInstances, floorHeight, interiorInstances, interiorsToLoad, modelFiles, partInstances, renderBudget, resolveColor, sceneInstances, wallBoxes } from '../src/world/kitGeometry.ts'
import { outsideWall } from '../src/world/theme.ts'

const fixture = makeFixtureWorld(1, 10)
const place = (id: string) => fixture.places.find((p) => p.id === id)!
const palette = kit.palettes.find((p) => p.id === 'harbour')!
const part = (id: string) => kit.parts.find((p) => p.id === id)!
const pos = (m: number[]): [number, number, number] => [m[12]!, m[13]!, m[14]!]
const withStyle = (p: Place, style: string, floors = 1): Place => ({ ...p, exterior: { ...p.exterior, style, floors } })

describe('matrices', () => {
  it('puts a point where translation, rotation about y and scale say (three.js column order)', () => {
    const m = compose([1, 2, 3], [0, Math.PI / 2, 0], [2, 1, 1])
    // The x axis, scaled by 2, turned a quarter about y, points along -z.
    expect(m[0]).toBeCloseTo(0, 6)
    expect(m[2]).toBeCloseTo(-2, 6)
    expect(pos(m)).toEqual([1, 2, 3])
  })
  it('multiplies so the right-hand transform acts first', () => {
    const move = compose([5, 0, 0], [0, 0, 0], [1, 1, 1])
    const turn = compose([0, 0, 0], [0, Math.PI / 2, 0], [1, 1, 1])
    // Turn, then move: the origin of the child lands at the move, not turned.
    expect(pos(multiply(move, turn))).toEqual([5, 0, 0])
    // Move, then turn the whole: the point at x = 5 swings round to z = -5.
    const swung = pos(multiply(turn, move))
    expect(swung[0]).toBeCloseTo(0, 6)
    expect(swung[2]).toBeCloseTo(-5, 6)
  })
})

describe('colours from a palette', () => {
  it('turns a palette slot into that palette\'s hex, and leaves a fixed hex alone', () => {
    expect(resolveColor('wall', palette)).toBe(palette.colors.wall)
    expect(resolveColor('#228833', palette)).toBe('#228833')
  })
  it('gives the same part other colours in another palette', () => {
    const other = kit.palettes.find((p) => p.id === 'coral')!
    expect(resolveColor('roof', palette)).not.toBe(resolveColor('roof', other))
  })
})

describe('a part in the world', () => {
  it('is one instance for each primitive, at the part\'s position plus the primitive\'s own', () => {
    const crate = part('crate')
    const instances = partInstances(crate, [10, 1, 5], 0, palette)
    expect(instances).toHaveLength(crate.primitives.length)
    const first = crate.primitives[0]!
    expect(pos(instances[0]!.matrix)).toEqual([10 + first.at[0], 1 + first.at[1], 5 + first.at[2]].map((n) => expect.closeTo(n, 6)))
    expect(instances[0]!.shape).toBe(first.shape)
    expect(instances[0]!.color).toBe(resolveColor(first.color, palette))
  })
  it('turns about its own origin when rotated', () => {
    const shelf = part('shelf-low')
    const straight = partInstances(shelf, [0, 0, 0], 0, palette)
    const turned = partInstances(shelf, [0, 0, 0], Math.PI / 2, palette)
    const a = pos(straight[0]!.matrix)
    const b = pos(turned[0]!.matrix)
    // (x, z) turned a quarter about y becomes (z, -x).
    expect(b[0]).toBeCloseTo(a[2]!, 5)
    expect(b[2]).toBeCloseTo(-a[0]!, 5)
    expect(b[1]).toBeCloseTo(a[1]!, 6)
  })
  it('is stretched by a scale, for walls and roofs that fit a footprint', () => {
    const wall = part('wall-timber')
    const scaled = partInstances(wall, [0, 0, 0], 0, palette, [2, 1, 1])
    expect(scaled[0]!.matrix[0]).toBeCloseTo(wall.primitives[0]!.size[0] * 2, 6)
  })
})

describe('the outside of a building (spec 5.3: a style is a set of wall, window and roof parts)', () => {
  const home = place('home')
  const at = (p: Place) => placeCentre(toLandPlace(p))

  it('is built from the style\'s own parts and the palette\'s colours', () => {
    const colors = new Set(exteriorInstances(home, kit, 0).map((i) => i.color))
    // The walls are the palette's wall, given colour enough to stay coloured in shade (`outsideWall`, look.md rule 2).
    expect(colors.has(outsideWall(kit.palettes.find((p) => p.id === home.exterior.palette)!.colors))).toBe(true)
  })

  it('has a roof above the walls, and walls all round, inside the footprint plus a little overhang', () => {
    const [px, pz] = at(home)
    const [fw, fd] = home.exterior.footprint
    const height = floorHeight(home) * home.exterior.floors
    const all = exteriorInstances(home, kit, 0)
    // The sign post stands out in front of the porch (SIGN_OUT, issues 356 and 366); everything else keeps to the footprint.
    const sign = signSpot(home, 0).position
    const isSign = (i: (typeof all)[number]) => Math.abs(pos(i.matrix)[2] - sign[2]) < 0.3 && Math.abs(pos(i.matrix)[0] - sign[0]) < 1.5
    expect(all.filter(isSign).length).toBeGreaterThan(0)
    for (const i of all.filter(isSign)) expect(Math.abs(pos(i.matrix)[2] - pz), 'sign z').toBeLessThanOrEqual(fd / 2 + SIGN_OUT + 0.2)
    const instances = all.filter((i) => !isSign(i))
    expect(instances.length).toBeGreaterThan(20)
    for (const i of instances) {
      const [x, y, z] = pos(i.matrix)
      expect(Math.abs(x - px), 'x').toBeLessThanOrEqual(fw / 2 + 1.5)
      expect(Math.abs(z - pz), 'z').toBeLessThanOrEqual(fd / 2 + 1.5)
      expect(y).toBeGreaterThanOrEqual(-0.01)
      expect(y).toBeLessThanOrEqual(height + 3.5)
    }
    expect(Math.max(...instances.map((i) => pos(i.matrix)[1]!))).toBeGreaterThan(height)
  })

  it('looks different for each of the five styles', () => {
    const counts = kit.styles.map((s) => exteriorInstances(withStyle(home, s.id), kit, 0).length)
    expect(new Set(counts).size).toBeGreaterThan(2)
  })

  it('has more of it for a taller building', () => {
    expect(exteriorInstances(withStyle(home, 'timber', 2), kit, 0).length).toBeGreaterThan(exteriorInstances(withStyle(home, 'timber', 1), kit, 0).length)
  })

  it('stands on the ground it is given', () => {
    const low = Math.min(...exteriorInstances(home, kit, 7).map((i) => pos(i.matrix)[1]!))
    expect(low).toBeGreaterThanOrEqual(7 - 0.01)
  })

  it('has an open doorway in the middle of the front wall (the +z side): nothing stands in it at walking height', () => {
    const [px, pz] = at(home)
    const [, fd] = home.exterior.footprint
    for (const i of exteriorInstances(home, kit, 0)) {
      const [x, y, z] = pos(i.matrix)
      const hy = Math.hypot(i.matrix[4]!, i.matrix[5]!, i.matrix[6]!) / 2
      const hx = Math.hypot(i.matrix[0]!, i.matrix[1]!, i.matrix[2]!) / 2
      // The slab the building stands on is looks only; the sign post stands to the side.
      if (hy < 0.1 || Math.abs(z - (pz + fd / 2 - 0.4)) > 0.3 || y - hy > 2.1) continue
      expect(Math.abs(x - px) - hx >= 1.2 || y - hy > 2.1, `a piece in the doorway at x ${x - px}`).toBe(true)
    }
  })
})

describe('the walls you cannot walk through (the same walls the cat\'s world has)', () => {
  const home = place('home')
  const boxes = wallBoxes(home)
  const [px, pz] = placeCentre(toLandPlace(home))
  const [fw, fd] = home.exterior.footprint

  it('is five boxes: back, left, right, and the front in two pieces either side of the door', () => {
    expect(boxes).toHaveLength(5)
  })
  it('reaches in as far as the cat\'s walls, and out only to the drawn wall\'s outer face (issues 611, 612, 617)', () => {
    const back = boxes.find((b) => Math.abs(b.z1 - (pz - fd / 2 + WALL)) < 1e-6 && b.x1 - b.x0 > fw / 2)!
    expect(back.z0).toBeCloseTo(pz - fd / 2 + OUTER_FACE, 6)
  })
  it('leaves the door open: nothing stands in the gap, and the gap is as wide as the cat\'s', () => {
    const front = boxes.filter((b) => Math.abs(b.z0 - (pz + fd / 2 - WALL)) < 1e-6 && b.x1 - b.x0 < fw)
    expect(front).toHaveLength(2)
    const [left, right] = front.sort((a, b) => a.x0 - b.x0)
    expect(left!.x1).toBeCloseTo(px - DOOR_HALF, 6)
    expect(right!.x0).toBeCloseTo(px + DOOR_HALF, 6)
  })
  // A visitor stopped by a wall must have that wall drawn right in front of its eyes, not 20 cm further on: from Home's doorway the
  // eyes slid past the drawn front wall's face while the collider still held the body, and the porch showed through (issues 611, 617).
  // (The tower's walls lean in as they rise, so a box round each would prove nothing; its walls stand on the same line at the foot.)
  it.each(['timber', 'stone', 'glass', 'tin-shack'])('has a drawn wall just inside each outer face of its colliders (%s)', (style) => {
    const p = withStyle(home, style)
    const boxesDrawn = exteriorInstances(p, kit, 0)
      .filter((i) => i.shape === 'box')
      .map((i) => {
        const m = i.matrix
        const half = [0, 1, 2].map((r) => (Math.abs(m[r]!) + Math.abs(m[r + 4]!) + Math.abs(m[r + 8]!)) / 2)
        return { min: [m[12]! - half[0]!, m[13]! - half[1]!, m[14]! - half[2]!], max: [m[12]! + half[0]!, m[13]! + half[1]!, m[14]! + half[2]!] }
      })
    const drawnAt = (x: number, y: number, z: number) => boxesDrawn.some((b) => x >= b.min[0]! && x <= b.max[0]! && y >= b.min[1]! && y <= b.max[1]! && z >= b.min[2]! && z <= b.max[2]!)
    const EYE_Y = 1.6
    const IN = 0.03
    const walls = wallBoxes(p)
    const back = walls.find((b) => b.x1 - b.x0 > fw / 2 && b.z0 < pz)!
    const left = walls.find((b) => b.z1 - b.z0 > fd / 2 && b.x0 < px)!
    const right = walls.find((b) => b.z1 - b.z0 > fd / 2 && b.x0 > px)!
    const frontRight = walls.find((b) => b.z0 > pz && b.x0 > px)!
    const frontLeft = walls.find((b) => b.z0 > pz && b.x1 < px)!
    // Just inside each collider's outer face, at eye height, near the door's jamb and along the walls.
    expect(drawnAt(frontRight.x0 + 0.1, EYE_Y, frontRight.z1 - IN)).toBe(true)
    expect(drawnAt(frontLeft.x1 - 0.1, EYE_Y, frontLeft.z1 - IN)).toBe(true)
    expect(drawnAt(frontRight.x0 + IN, EYE_Y, frontRight.z1 - 0.1)).toBe(true)
    expect(drawnAt(px, EYE_Y, back.z0 + IN)).toBe(true)
    expect(drawnAt(left.x0 + IN, EYE_Y, pz)).toBe(true)
    expect(drawnAt(right.x1 - IN, EYE_Y, pz)).toBe(true)
  })
  it('stays inside the footprint and as tall as the building', () => {
    for (const b of boxes) {
      expect(b.x0).toBeGreaterThanOrEqual(px - fw / 2 - 1e-6)
      expect(b.x1).toBeLessThanOrEqual(px + fw / 2 + 1e-6)
      expect(b.z0).toBeGreaterThanOrEqual(pz - fd / 2 - 1e-6)
      expect(b.z1).toBeLessThanOrEqual(pz + fd / 2 + 1e-6)
      expect(b.height).toBeCloseTo(floorHeight(home) * home.exterior.floors, 6)
    }
  })
})

describe('the inside of a building (spec 4.6: only the place the visitor is in, and its neighbours, are loaded in full)', () => {
  it('is the furniture of each room, on its floor, and the lining of the walls', () => {
    const home = place('home')
    // But for the starter's large frame, hung over the door: nothing is drawn in a doorway (issues 342, 354; doorway.test.ts).
    // Window parts against a wall are drawn as that wall's windows instead (issue 346), and the walls are lined inside (issue 358).
    const { consumed } = windowLayout(home)
    const all = home.rooms.flatMap((r, ri) => r.parts.map((p, k) => ({ r, p, key: partKey(ri, k) })))
    const notInDoor = all.filter(({ r, p }) => !partInDoorway(home, kit, r, p, 0))
    expect(all.length - notInDoor.length).toBe(1)
    const count = notInDoor.filter(({ key }) => !consumed.has(key)).reduce((n, { p }) => n + kit.parts.find((k) => k.id === p.part)!.primitives.length, 0)
    const lining = buildingModel(home, kit, 0)!.inside.length
    expect(lining).toBeGreaterThan(0)
    // And the floor, and the panes over the windows from inside (issue 435).
    const panes = buildingModel(home, kit, 0)!.insidePanes.length
    expect(panes).toBeGreaterThan(0)
    expect(interiorInstances(home, kit, 0)).toHaveLength(count + 1 + lining + panes)
  })
  it('loads the places in the visitor\'s chunk and the chunks around it, and no others', () => {
    const land = createLand(1, fixture.places.map(toLandPlace))
    const [vx, vz] = placeCentre(toLandPlace(place('home')))
    const loaded = interiorsToLoad(fixture.places, { x: vx, z: vz })
    expect(loaded.has('home') && loaded.has('workshop')).toBe(true)
    for (const p of fixture.places) {
      const near = Math.abs(p.chunk[0] - 0) <= 1 && Math.abs(p.chunk[1] - 0) <= 1
      expect(loaded.has(p.id), p.id).toBe(near)
    }
    expect(land.placesIn([0, 0]).length).toBe(2)
  })
  it('loads nothing when nobody is looking', () => {
    expect(interiorsToLoad(fixture.places, null).size).toBe(0)
  })
})

describe('the whole scene as instanced shapes (a draw call per shape, however many places)', () => {
  const land = createLand(1, fixture.places.map(toLandPlace))
  const heightAt = (x: number, z: number) => land.heightAt(x, z)
  const all = new Set(fixture.places.map((p) => p.id))
  const near = interiorsToLoad(fixture.places, { x: 8, z: 16 })

  it('groups every primitive by shape, with a matrix and a colour each', () => {
    const scene = sceneInstances(fixture.places, kit, { heightAt, interiors: near })
    expect([...SHAPES].sort()).toEqual(['box', 'cone', 'cylinder', 'sphere'])
    for (const shape of SHAPES) {
      expect(scene[shape].matrices.length).toBe(scene[shape].count * 16)
      expect(scene[shape].colors.length).toBe(scene[shape].count * 3)
    }
    expect(scene.box.count).toBeGreaterThan(100)
  })

  it('has more of it with every interior loaded than with only the nearby ones', () => {
    const some = sceneInstances(fixture.places, kit, { heightAt, interiors: near })
    const every = sceneInstances(fixture.places, kit, { heightAt, interiors: all })
    expect(every.box.count).toBeGreaterThan(some.box.count)
  })

  it('stands each building on the ground under it', () => {
    const scene = sceneInstances([place('home')], kit, { heightAt, interiors: new Set() })
    const [hx, hz] = placeCentre(toLandPlace(place('home')))
    const ground = heightAt(hx, hz)
    const ys = Array.from({ length: scene.box.count }, (_, i) => scene.box.matrices[i * 16 + 13]!)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(ground - 0.01)
  })

  it('stays within the render budget for the 10-place fixture: at most 5 draw calls (four shapes and the see-through glass) and 80,000 triangles for all the buildings', () => {
    const budget = renderBudget(sceneInstances(fixture.places, kit, { heightAt, interiors: near }))
    expect(budget.drawCalls).toBeLessThanOrEqual(5)
    expect(budget.triangles).toBeLessThanOrEqual(80_000)
  })

  it('stays within the budget for a full world of 64 places, because only the interiors near the visitor are loaded', () => {
    const big = makeFixtureWorld(3, 64)
    const bigLand = createLand(3, big.places.map(toLandPlace))
    const budget = renderBudget(sceneInstances(big.places, kit, { heightAt: (x, z) => bigLand.heightAt(x, z), interiors: interiorsToLoad(big.places, { x: 8, z: 16 }) }))
    expect(budget.drawCalls).toBeLessThanOrEqual(5)
    expect(budget.triangles).toBeLessThanOrEqual(300_000)
  })

  it('counts a triangle budget from the shapes\' own triangles', () => {
    expect(SHAPE_TRIANGLES.box).toBe(12)
    const one = renderBudget({ box: { matrices: new Float32Array(16), colors: new Float32Array(3), glow: new Float32Array(0), count: 1 }, sphere: { matrices: new Float32Array(0), colors: new Float32Array(0), glow: new Float32Array(0), count: 0 }, cylinder: { matrices: new Float32Array(0), colors: new Float32Array(0), glow: new Float32Array(0), count: 0 }, cone: { matrices: new Float32Array(0), colors: new Float32Array(0), glow: new Float32Array(0), count: 0 } })
    expect(one).toEqual({ drawCalls: 1, triangles: 12 })
  })
})

describe("parts that are models (spec 5.3: a model stands in for the primitives, which stay as the fallback)", () => {
  const grove = (): Place => {
    const home = place('home')
    return { ...home, rooms: [{ ...home.rooms[0]!, parts: [{ part: 'tree-round', at: [3, 0, 2], rot: 0 }] }] }
  }
  const land = createLand(1, fixture.places.map(toLandPlace))
  const heightAt = (x: number, z: number) => land.heightAt(x, z)
  const draw = (models: string[]) => sceneInstances([grove()], kit, { heightAt, interiors: new Set(['home']), models: new Set(models) })

  it('is drawn from its primitives until its model has loaded (and if it never does)', () => {
    const scene = draw([])
    expect(scene.models).toEqual({})
    expect(scene.sphere.count).toBeGreaterThan(0)
  })

  it("is one model instance, at the part's place and the kit's scale, once its model is there, and its primitives are not drawn", () => {
    const before = draw([])
    const after = draw(['tree_default.glb'])
    const matrices = after.models['tree_default.glb']!
    expect(matrices).toHaveLength(16)
    const [px, pz] = placeCentre(toLandPlace(place('home')))
    expect(matrices[12]).toBeCloseTo(px + 3, 4)
    expect(matrices[14]).toBeCloseTo(pz + 2, 4)
    expect(matrices[13]).toBeCloseTo(heightAt(px, pz), 4)
    const scale = kit.parts.find((p) => p.id === 'tree-round')!.model!.scale
    expect(Math.hypot(matrices[0]!, matrices[1]!, matrices[2]!)).toBeCloseTo(scale, 4)
    expect(Math.hypot(matrices[4]!, matrices[5]!, matrices[6]!)).toBeCloseTo(scale, 4)
    expect(after.sphere.count).toBeLessThan(before.sphere.count)
  })

  it('turns with the part', () => {
    const turned: Place = { ...grove(), rooms: [{ ...grove().rooms[0]!, parts: [{ part: 'tree-round', at: [0, 0, 0], rot: Math.PI / 2 }] }] }
    const scene = sceneInstances([turned], kit, { heightAt, interiors: new Set(['home']), models: new Set(['tree_default.glb']) })
    const m = scene.models['tree_default.glb']!
    const scale = kit.parts.find((p) => p.id === 'tree-round')!.model!.scale
    // Turned a quarter about y, the x axis points along -z.
    expect(m[0]).toBeCloseTo(0, 5)
    expect(m[2]).toBeCloseTo(-scale, 5)
  })

  it('uses only the models that have loaded: another file is still primitives', () => {
    const scene = draw(['tree_pineTallA.glb'])
    expect(scene.models).toEqual({})
  })

  it('lists the model files the kit uses, once each, so they can be loaded', () => {
    expect(modelFiles(kit)).toEqual(['rock_largeA.glb', 'rock_smallA.glb', 'tree_default.glb', 'tree_pineDefaultA.glb', 'tree_pineTallA.glb'])
  })

  it('counts models in the render budget, at the most a model can cost (the folder test holds every file to it)', () => {
    expect(MODEL_LIMITS).toEqual({ meshes: 2, triangles: 2000 })
    const base = renderBudget(draw([]))
    const withModel = renderBudget(draw(['tree_default.glb']))
    expect(withModel.drawCalls - base.drawCalls).toBeGreaterThanOrEqual(-4)
    const modelOnly = renderBudget({ ...draw([]), box: { matrices: new Float32Array(0), colors: new Float32Array(0), glow: new Float32Array(0), count: 0 }, sphere: { matrices: new Float32Array(0), colors: new Float32Array(0), glow: new Float32Array(0), count: 0 }, cylinder: { matrices: new Float32Array(0), colors: new Float32Array(0), glow: new Float32Array(0), count: 0 }, cone: { matrices: new Float32Array(0), colors: new Float32Array(0), glow: new Float32Array(0), count: 0 }, models: { 'a.glb': new Float32Array(32), 'b.glb': new Float32Array(16) } })
    expect(modelOnly).toEqual({ drawCalls: 2 * MODEL_LIMITS.meshes, triangles: 3 * MODEL_LIMITS.triangles })
  })
})

describe('windows and lamps that light at night', () => {
  const home = place('home')
  const withLamps = (p: Place, lamps: boolean): Place => ({ ...p, state: { ...p.state, lamps } })
  const glowing = (p: Place, opts: { nowMs?: number; interiors?: ReadonlySet<string> } = {}) => {
    const scene = sceneInstances([p], kit, { heightAt: () => 0, interiors: opts.interiors ?? new Set(), nowMs: opts.nowMs })
    return SHAPES.reduce((n, shape) => n + [...scene[shape].glow].filter((g) => g === 1).length, 0)
  }

  it('turns the lamps off in a closed place: no glowing windows outside, and no lit lamps inside', () => {
    const closed: Place = { ...home, state: { ...home.state, lamps: true, closed: { at: '2026-11-18T10:00:00Z', reason: 'Quiet.' } } }
    expect(glowing(withLamps(home, true), {})).toBeGreaterThan(0)
    expect(glowing(closed, {})).toBe(0)
    expect(glowing(closed, { interiors: new Set([home.id]) })).toBe(0)
    // Opened again (a tend clears `closed`), the lamps are as they were.
    expect(glowing({ ...closed, state: { ...closed.state, closed: null } }, {})).toBe(glowing(withLamps(home, true), {}))
  })

  it('marks the lit things of a building to glow (windows, screens, edges) in the palette glow colour, and nothing else', () => {
    const glowColor = kit.palettes.find((p) => p.id === home.exterior.palette)!.colors.glow
    const outside = exteriorInstances(home, kit, 0)
    expect(outside.filter((i) => i.glow).length).toBeGreaterThan(2)
    for (const i of outside) expect(i.glow ?? false, i.color).toBe(i.color === glowColor)
  })

  it('is a round window with its glass standing up in the wall, not a disc on the floor', () => {
    const round = part('window-round')
    const glass = round.primitives.find((p) => p.glow)!
    expect(glass.at[1], 'the middle of the window').toBeGreaterThan(0.3)
    expect(glass.rotation?.[0] ?? 0, 'turned to face along z').toBeCloseTo(Math.PI / 2, 4)
    for (const p of round.primitives) expect(p.at[1], 'inside the height of the part').toBeGreaterThan(0.3)
  })

  it('packs a glow of 0 or 1 for every instance of every shape', () => {
    const scene = sceneInstances(fixture.places, kit, { heightAt: () => 0, interiors: new Set(fixture.places.map((p) => p.id)) })
    for (const shape of SHAPES) {
      expect(scene[shape].glow.length).toBe(scene[shape].count)
      for (const g of scene[shape].glow) expect([0, 1]).toContain(g)
    }
  })

  it('lights every window of a place that is cared for and has its lamps on', () => {
    const glass = exteriorInstances(home, kit, 0).filter((i) => i.glow).length
    expect(glowing(withLamps(home, true))).toBe(glass)
  })

  it('leaves the windows dark when the place has turned its lamps off', () => {
    expect(glowing(withLamps(home, false))).toBe(0)
  })

  it('leaves the windows dark when the place is neglected, as its lamps go out (spec 4.4)', () => {
    const far = place('place-03')
    const later = Date.parse(FIXTURE_NOW) + 100 * 86_400_000
    expect(glowing(withLamps(far, true), { nowMs: later })).toBe(0)
    expect(glowing(withLamps(far, true))).toBeGreaterThan(0)
  })

  it('lights the lamps inside, from the glow of the palette, only while the lamps are on', () => {
    const inside = new Set([home.id])
    const lampsOn = glowing(withLamps(home, true), { interiors: inside }) - glowing(withLamps(home, true))
    expect(lampsOn).toBeGreaterThan(0)
    expect(glowing(withLamps(home, false), { interiors: inside })).toBe(0)
  })
})

describe('a closed place has a boarded door (spec 9.9)', () => {
  const open = place('home')
  const closed: Place = { ...open, state: { ...open.state, closed: { at: '2026-11-18T10:00:00Z', reason: 'Quiet for now.' } } }
  const [px] = placeCentre(toLandPlace(open))

  it('has boards across the door gap, in front of it, that an open place does not have', () => {
    const before = exteriorInstances(open, kit, 0)
    const after = exteriorInstances(closed, kit, 0)
    const key = (i: { shape: string; matrix: number[] }) => `${i.shape}:${i.matrix.map((n) => n.toFixed(3)).join(',')}`
    const had = new Set(before.map(key))
    const boards = after.filter((i) => !had.has(key(i)))
    expect(boards.length).toBeGreaterThanOrEqual(3)
    for (const b of boards) {
      const [x, y] = pos(b.matrix)
      expect(b.shape).toBe('box')
      expect(Math.abs(x - px)).toBeLessThanOrEqual(DOOR_HALF + 0.3)
      expect(y).toBeGreaterThan(0.2)
      expect(y).toBeLessThan(2.4)
    }
    // Nothing that was there is taken away.
    expect(after.length).toBe(before.length + boards.length)
  })

  it('cannot be walked into: a box fills the door gap, and an open place keeps the gap', () => {
    const gap = (p: Place) => wallBoxes(p).some((b) => b.z1 - b.z0 <= 1 && b.z0 > placeCentre(toLandPlace(p))[1] && b.x0 <= px - DOOR_HALF + 1e-9 && b.x1 >= px + DOOR_HALF - 1e-9)
    expect(gap(closed)).toBe(true)
    expect(gap(open)).toBe(false)
  })

  it('is drawn the same as before for a place that is open', () => {
    expect(exteriorInstances({ ...open, state: { ...open.state, closed: null } }, kit, 0)).toEqual(exteriorInstances(open, kit, 0))
  })
})

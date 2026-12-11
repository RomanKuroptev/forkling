/**
 * The visitor's body and lens. The capsule is 0.3 m (a wider one was tried for the pink wall and shown no gain; the walls now carry a
 * faint seam pattern instead, `WALL_SEAM`), and a narrow screen gets a taller lens.
 */
export const CAPSULE_RADIUS = 0.3
export const CAPSULE_HALF_HEIGHT = 0.45

/** The vertical field of view of a normal screen (degrees), and the width over height under which a screen counts as narrow. */
export const FOV_NORMAL = 70
export const NARROW_ASPECT = 0.6
export const FOV_MAX = 100

/**
 * A narrow screen (a phone upright, 0.46) gets a taller field of view so its sideways view is what an aspect of 0.6 has: a wall
 * at a body's width then shows its edges and the ground, not one flat colour. Wide screens keep 70 degrees.
 */
export function fovFor(aspect: number): number {
  if (!(aspect > 0) || aspect >= NARROW_ASPECT) return FOV_NORMAL
  const half = Math.tan((FOV_NORMAL * Math.PI) / 360) * (NARROW_ASPECT / aspect)
  return Math.min(FOV_MAX, (2 * Math.atan(half) * 180) / Math.PI)
}

import type { Point2 } from '@forkling/sim'

/**
 * Where Merge is drawn on the ground plane, how big (its drawing scale) and the way it faces (radians, 0 along +z), written by the
 * forkling each frame and read by the player (`keepAway.ts`) and the audit harness (`__qa.merge()`). `back` is how far its drawn body
 * (tail and all) reaches behind its middle on the ground, in meters at its drawing scale: the player keeps the visitor off it.
 */
export const mergeSpot: { position: Point2 | null; scale: number; heading: number; back: number } = { position: null, scale: 1.35, heading: 0, back: 0 }

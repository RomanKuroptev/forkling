import { describe, expect, it } from 'vitest'
import { parseRequest } from '../src/builds/sandbox-runner.ts'

/** The runner takes a viewport of whole pixels from 1 to 2000 a side, and refuses anything else. */
const page = (viewport: unknown) => JSON.stringify({ mode: 'page', files: {}, shell: 's.html', frame: 'f.html', durationMs: 1000, viewport, globals: [] })

describe('the runner checks the viewport', () => {
  it('takes the sizes in use: the work frame and the phone', () => {
    expect(parseRequest(page({ width: 640, height: 480 })).mode).toBe('page')
    expect(parseRequest(page({ width: 390, height: 844 })).mode).toBe('page')
    expect(parseRequest(page({ width: 1, height: 2000 })).mode).toBe('page')
  })
  it('refuses a side that is not a whole number from 1 to 2000', () => {
    for (const bad of [0, -5, 2001, 100_000, 390.5, Number.NaN, '390', null, undefined]) {
      expect(() => parseRequest(page({ width: bad, height: 844 }))).toThrow('a bad viewport')
      expect(() => parseRequest(page({ width: 390, height: bad }))).toThrow('a bad viewport')
    }
    expect(() => parseRequest(page(null))).toThrow('a bad viewport')
    expect(() => parseRequest(page({}))).toThrow('a bad viewport')
  })
})

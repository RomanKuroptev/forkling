import { readdirSync, readFileSync, statSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The server runs the engine's .ts files with plain node, which strips the types and refuses any syntax it cannot strip (a parameter
 * property, an enum, a namespace): ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX the moment the file is imported. `erasableSyntaxOnly` in
 * tsconfig.base.json catches it at typecheck; this checks every file with node's own stripper too, without running any of them.
 * The viewer is bundled by Vite, so it is not here.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url))
const DIRS = ['apps/mind/src', 'apps/mind/scripts', 'apps/qa/src', 'apps/site/src', 'packages/schema/src', 'packages/sim/src', 'species/cat/src']

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : tsFiles(full)
    return name.endsWith('.ts') && !name.endsWith('.d.ts') ? [full] : []
  })
}

describe('every .ts file node runs directly strips cleanly', () => {
  const files = DIRS.flatMap((d) => {
    try {
      return tsFiles(join(root, d))
    } catch {
      return []
    }
  })

  it('finds the engine files', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(files.some((f) => f.replaceAll('\\', '/').endsWith('apps/mind/src/acts/queue.ts'))).toBe(true)
  })

  it('has no syntax that type stripping refuses', () => {
    const refused: string[] = []
    for (const f of files) {
      try {
        stripTypeScriptTypes(readFileSync(f, 'utf8'))
      } catch (e) {
        refused.push(`${relative(root, f)}: ${(e as Error).message.split('\n')[0]}`)
      }
    }
    expect(refused).toEqual([])
  })

  it('would catch a parameter property', () => {
    expect(() => stripTypeScriptTypes('class A { constructor(readonly x: number) {} }')).toThrow()
  })
})

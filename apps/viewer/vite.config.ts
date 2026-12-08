import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))

/** Every file under `dir`, as paths relative to it with `/`. */
function listFiles(dir: string, base = ''): string[] {
  return readdirSync(join(dir, base)).flatMap((name) => {
    const rel = base ? `${base}/${name}` : name
    return statSync(join(dir, rel)).isDirectory() ? listFiles(dir, rel) : [rel]
  })
}

/**
 * Development only (`apply: 'serve'`, so it is never in a build): `VITE_SAMPLE=day-7 pnpm dev` serves one of lane S's sample worlds
 * (`test/fixtures/v5/<name>/`) the way `?world=local` reads it: its files at `/world/<path>` with `/world/manifest.json`, and its
 * `now.json` at `/now.json`. Open `/?world=local`. The audit harness serves the same files itself (`apps/qa/src/world/serve.ts`).
 */
function sampleWorld(): Plugin {
  const name = process.env.VITE_SAMPLE
  return {
    name: 'forkling-sample-world',
    apply: 'serve',
    configureServer(server) {
      if (!name) return
      const root = resolve(here, '../../test/fixtures/v5', name)
      if (!existsSync(join(root, 'world'))) throw new Error(`VITE_SAMPLE=${name}: no such sample at ${root}`)
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0]!)
        const send = (file: string, type: string) => {
          res.setHeader('content-type', type)
          res.end(readFileSync(file))
        }
        if (path === '/world/manifest.json') {
          res.setHeader('content-type', 'application/json')
          return res.end(JSON.stringify(listFiles(join(root, 'world'))))
        }
        if (path === '/now.json') return send(join(root, 'now.json'), 'application/json')
        if (path.startsWith('/world/') && !path.includes('..')) {
          const file = join(root, 'world', path.slice('/world/'.length))
          if (existsSync(file) && statSync(file).isFile()) return send(file, file.endsWith('.json') ? 'application/json' : 'text/plain')
        }
        next()
      })
    },
  }
}

// GitHub Pages serves the viewer under /<repo>/; the deploy workflow sets VITE_BASE.
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  plugins: [react(), sampleWorld()],
  // Rapier inlines its WASM, so one large chunk is expected.
  build: { chunkSizeWarningLimit: 4000 },
})

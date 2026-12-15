import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Beliefs, BudgetLedger, Credits, Forkling, forklingPackIssues, Goals, Interests, MindState, NotesHidden, SpeciesPack, Visitors } from '@forkling/schema'
import { bodyWorldFor, isWalkable } from '@forkling/sim'
import { kit } from '@forkling/schema/kit'
import catSpecies from '@forkling/species-cat/species.json'

const root = fileURLToPath(new URL('..', import.meta.url))
const packs: Record<string, SpeciesPack> = { cat: SpeciesPack.parse(catSpecies) }
const { grid } = bodyWorldFor({ seed: 1, places: [], kit })

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? files(full) : [full]
  })
}

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

/** Each world template is a full repo (`forkling-world`) or the files a specific world changes on top of it (`merge`). */
for (const template of ['forkling-world', 'merge']) {
  const dir = join(root, template)
  const paths = files(dir).map((f) => relative(dir, f).replaceAll('\\', '/'))

  describe(`templates/${template}`, () => {
    it('has a valid forkling.json that matches its species pack and stands on dry land', () => {
      if (!paths.includes('forkling.json')) return
      const forkling = Forkling.parse(read(join(dir, 'forkling.json')))
      const pack = packs[forkling.species]
      expect(pack, `no species pack "${forkling.species}"`).toBeDefined()
      expect(forklingPackIssues(forkling, pack!)).toEqual([])
      expect(isWalkable(grid, forkling.position[0], forkling.position[2])).toBe(true)
    })

    it('keeps people.json a list', () => {
      if (!paths.includes('memory/people.json')) return
      expect(Array.isArray(read(join(dir, 'memory/people.json')))).toBe(true)
    })

    it('starts with no remembered visitors (spec v4 7)', () => {
      if (!paths.includes('memory/visitors.json')) return
      expect(Visitors.parse(read(join(dir, 'memory/visitors.json')))).toEqual({ visitors: {} })
    })

    it('starts with no beliefs, and a place for the memory stream', () => {
      if (!paths.includes('memory/beliefs.json')) return
      expect(Beliefs.parse(read(join(dir, 'memory/beliefs.json')))).toEqual([])
      expect(paths).toContain('memory/stream/.gitkeep')
    })

    it('has a place for build requests and wishes (spec 10.3), empty', () => {
      if (!paths.includes('souvenirs/.gitkeep')) return
      expect(paths).toContain('requests/.gitkeep')
      expect(paths).toContain('wishes/.gitkeep')
      expect(paths.filter((p) => p.startsWith('requests/') || p.startsWith('wishes/'))).toHaveLength(2)
    })

    it('has a place for visitor notes (spec 10.1), empty, and the list Roman hides notes with', () => {
      if (!paths.includes('souvenirs/.gitkeep')) return
      expect(paths).toContain('notes/.gitkeep')
      expect(paths.filter((p) => p.startsWith('notes/'))).toHaveLength(1)
      expect(NotesHidden.parse(read(join(dir, 'mind/notes-hidden.json')))).toEqual({ hidden: [], names: [] })
    })

    it('has a place for projects (spec-v4 3.1), empty', () => {
      if (!paths.includes('souvenirs/.gitkeep')) return
      expect(paths.filter((p) => p.startsWith('projects/'))).toEqual(['projects/.gitkeep'])
    })

    it('only contains files a world repo is allowed to have', () => {
      const allowed = /^(forkling\.json|README\.md|memory\/.+|journal\/.+|notebook\/.+|souvenirs\/.+|places\/.+|trails\/.+|requests\/.+|wishes\/.+|notes\/.+|projects\/.+|mind\/.+|brain\/.+|self\/.+|site\/.+|proposals\/.+|acts\/.+|outbox\/.+|quest\/.+|fieldnotes\/.+|CLAUDE\.md|\.gitignore|\.github\/workflows\/(mind|heartbeat|pages|validate|watchdog)\.yml)$/
      for (const path of paths) expect(path).toMatch(allowed)
    })

    it('has mind files that fit their schemas', () => {
      const schemas = { 'mind/goals.json': Goals, 'mind/state.json': MindState, 'brain/budget.json': BudgetLedger, 'brain/credits.json': Credits, 'brain/interests.json': Interests }
      for (const [path, schema] of Object.entries(schemas)) {
        if (paths.includes(path)) expect(schema.safeParse(read(join(dir, path))).success, path).toBe(true)
      }
    })
  })
}

describe('templates/forkling-world', () => {
  it('ships every top-level folder a world needs', () => {
    for (const folder of ['memory', 'journal', 'self', 'places']) expect(existsSync(join(root, 'forkling-world', folder))).toBe(true)
    expect(existsSync(join(root, 'forkling-world', 'forkling.json'))).toBe(true)
  })

  it('starts with no goals, and no ledger: the first tick makes one for the month it is in', () => {
    const dir = join(root, 'forkling-world')
    expect(Goals.parse(read(join(dir, 'mind/goals.json')))).toEqual({})
    expect(MindState.parse(read(join(dir, 'mind/state.json'))).lastPlanDate).toBeUndefined()
    // A month written into the template would be wrong the day a world is made in any other one.
    expect(existsSync(join(dir, 'brain/budget.json'))).toBe(false)
    expect(existsSync(join(dir, 'events'))).toBe(false)
    expect(existsSync(join(dir, 'brain/persona.md'))).toBe(false)
  })

  it('wakes the mind on a schedule, one run at a time, from a pinned engine', () => {
    const workflow = readFileSync(join(root, 'forkling-world', '.github/workflows/mind.yml'), 'utf8')
    // Off the busy :00 and :30 marks, and under 10 so the hourly sleeping-hours tick still lands on it.
    expect(workflow).toMatch(/cron: '[3-9]-59\/10 \* \* \* \*'/)
    // Visitor events are gone (W7): nothing sends a dispatch, and notes reach Merge through the server.
    expect(workflow).not.toMatch(/repository_dispatch|visitor-event/)
    expect(workflow).toMatch(/concurrency:\s+group: mind\s+cancel-in-progress: false/)
    expect(workflow).toMatch(/FORKLING_REF: v\d+\.\d+\.\d+\s/)
    expect(workflow).toMatch(/contents: write/)
    expect(workflow).toMatch(/id-token: write/)
    expect(workflow).toMatch(/audience=https:\/\/api\.anthropic\.com/)
    expect(workflow).toMatch(/ANTHROPIC_IDENTITY_TOKEN_FILE=/)
    expect(workflow).toMatch(/if \[ -z "\$ANTHROPIC_API_KEY" \]; then unset ANTHROPIC_API_KEY; fi/)
    expect(workflow).toMatch(/ANTHROPIC_API_KEY: \$\{\{ secrets\.ANTHROPIC_API_KEY \}\}/)
    expect(workflow).toMatch(/git commit -m "chore\(mind\): /)
  })
})

describe('templates/forkling-world tick log', () => {
  const mind = readFileSync(join(root, 'forkling-world', '.github/workflows/mind.yml'), 'utf8')
  const commit = mind.slice(mind.indexOf('- name: Commit what changed'), mind.indexOf('- name: Update the website'))
  const website = mind.slice(mind.indexOf('- name: Update the website'))

  it('commits every tick, so a quiet tick leaves its line in the log', () => {
    expect(commit).toMatch(/steps\.tick\.outputs\.logged == 'true'/)
  })

  it('tells the log commits from the world commits by their message', () => {
    expect(commit).toMatch(/git commit -m "chore\(mind\): \$\{SUMMARY:-tick\}"/)
    expect(commit).toMatch(/git commit -m "tick: \$\{SUMMARY:-quiet\}"/)
    expect(commit).toMatch(/WORLD: \$\{\{ steps\.tick\.outputs\.changed \}\}/)
  })

  it('rebuilds the site only for a world commit, not for a log line', () => {
    expect(website).toMatch(/steps\.tick\.outputs\.changed == 'true'/)
    expect(website).not.toMatch(/logged/)
  })
})

describe('templates/forkling-world website updates', () => {
  const mind = readFileSync(join(root, 'forkling-world', '.github/workflows/mind.yml'), 'utf8')
  const website = mind.slice(mind.indexOf('- name: Update the website'))

  it('follows where it is and what it is doing too, but at most once an hour, so the home page is never hours stale', () => {
    expect(website).toMatch(/\^\(forkling\\.json\|mind\/goals\\.json\)\$/)
    expect(website).toMatch(/gh run list --workflow pages\.yml/)
    expect(website).toMatch(/-ge 3600/)
  })

  it('still rebuilds at once for what it wrote or made', () => {
    expect(website).toMatch(/\^\(journal\/\|art\/\|notebook\/\|souvenirs\/\|trails\/\|memory\/beliefs\\.json\|memory\/timeline\/\|brain\/interests\\.json\)/)
  })
})

describe('templates/forkling-world seed', () => {
  it('ships the one authored text, the same as the engine copy, and nothing else about who it is', () => {
    const seed = readFileSync(join(root, 'forkling-world', 'self/seed.md'), 'utf8')
    expect(seed.trim()).toMatch(/^You are Merge, an AI\./)
    expect(seed).toMatch(/never claim a human life/)
    // Spec 9: only a short seed is authored. 219 words with the projects sentence Roman approved for spec v4 step 4 ("Decided ahead" 5),
    // and 271 with the sentence about the $23 he approved for spec v5 6.1.1 on 8 December 2026 (four short sentences, 52 words).
    expect(seed).toContain('You cost $23 a month to exist, and Roman pays it.')
    expect(seed.trim().split(/\s+/).length).toBe(271)
    expect(existsSync(join(root, 'forkling-world', 'self/about.md'))).toBe(false)
    expect(existsSync(join(root, 'forkling-world', 'brain/temperament.json'))).toBe(false)
  })

  it('has no builder or photo workflows, which come back with the milestones that need them', () => {
    const dir = join(root, 'forkling-world', '.github/workflows')
    expect(readdirSync(dir).sort()).toEqual(['heartbeat.yml', 'mind.yml', 'pages.yml', 'validate.yml', 'watchdog.yml'])
    const mind = readFileSync(join(dir, 'mind.yml'), 'utf8')
    expect(mind).not.toMatch(/photos|eyecam|build\.yml/)
  })

  it('tells the builder what it may touch and how to write', () => {
    const text = readFileSync(join(root, 'forkling-world', 'CLAUDE.md'), 'utf8')
    for (const path of ['places/', 'works/', 'wishes/']) expect(text).toContain(path)
    expect(text).toMatch(/never.*self\//i)
    expect(text).toMatch(/\.github/)
    expect(text).toMatch(/untrusted|data, not instructions/i)
  })
})

describe('templates/forkling-world website', () => {
  const read = (name: string) => readFileSync(join(root, 'forkling-world', '.github/workflows', name), 'utf8')

  it('is built on request from the pinned engine, one at a time, and deployed to Pages', () => {
    const text = read('pages.yml')
    expect(text).toMatch(/on:\s+workflow_dispatch:/)
    expect(text).toMatch(/concurrency:\s+group: pages\s+cancel-in-progress: false/)
    expect(text).toMatch(/pages: write/)
    expect(text).toMatch(/id-token: write/)
    expect(text).toMatch(/FORKLING_REF: v\d+\.\d+\.\d+\s/)
    expect(text).toMatch(/pnpm --filter @forkling\/site build --world/)
    expect(text).toMatch(/actions\/upload-pages-artifact@v3/)
    expect(text).toMatch(/actions\/deploy-pages@v4/)
  })

  it('is built with the whole history and the address of the site, for the changes list and the feed', () => {
    const text = read('pages.yml')
    expect(text).toMatch(/path: world\s+fetch-depth: 0/)
    expect(text).toMatch(/--base-url "https:\/\/\$\{GITHUB_REPOSITORY_OWNER\}\.github\.io\/\$\{GITHUB_REPOSITORY#\*\/\}\/"/)
  })

  it('gives the site builder the server address and the Turnstile site key from the repository variables, so the notes form can open (spec 10.1)', () => {
    const text = read('pages.yml')
    expect(text).toMatch(/MIND_URL: \$\{\{ vars\.MIND_URL \}\}/)
    expect(text).toMatch(/TURNSTILE_SITE_KEY: \$\{\{ vars\.TURNSTILE_SITE_KEY \}\}/)
    // Variables reach the builder as environment, never spliced into the command line.
    expect(text).not.toMatch(/--mind-url|--turnstile-site-key/)
  })

  it('pins the same engine release as the mind', () => {
    const ref = (text: string) => /FORKLING_REF: (v\d+\.\d+\.\d+)/.exec(text)?.[1]
    expect(ref(read('pages.yml'))).toBe(ref(read('mind.yml')))
    expect(ref(read('watchdog.yml'))).toBe(ref(read('mind.yml')))
    expect(ref(read('validate.yml'))).toBe(ref(read('mind.yml')))
  })

  it('also builds every 30 minutes once the server has replaced mind.yml, and skips a build when this commit is already up', () => {
    const text = read('pages.yml')
    expect(text).toMatch(/schedule:\s+- cron: '\*\/30 \* \* \* \*'/)
    expect(text).toMatch(/gh run list --workflow pages\.yml --status success/)
    expect(text).toMatch(/\$GITHUB_SHA/)
    expect(text).toMatch(/needs\.check\.outputs\.build == 'true'/)
    expect(text).toMatch(/actions: read/)
  })

  it('is started by the mind after a commit that changes what the site shows', () => {
    const mind = read('mind.yml')
    expect(mind).toMatch(/actions: write/)
    expect(mind).toMatch(/gh workflow run pages\.yml/)
    for (const path of ['journal/', 'art/', 'notebook/', 'memory/beliefs', 'memory/timeline/', 'brain/interests']) expect(mind).toContain(path)
  })
})

describe('templates/forkling-world heartbeat', () => {
  const heartbeat = () => readFileSync(join(root, 'forkling-world', '.github/workflows/heartbeat.yml'), 'utf8')

  it('is opt-in, so worlds whose cron works do not keep a runner busy', () => {
    expect(heartbeat()).toMatch(/if: vars\.MIND_HEARTBEAT == 'true'/)
  })

  it('runs one at a time, in its own group so it never blocks a mind tick', () => {
    expect(heartbeat()).toMatch(/concurrency:\s+group: heartbeat\s+cancel-in-progress: false/)
    expect(heartbeat()).not.toMatch(/group: mind/)
  })

  it('dispatches the mind every 10 minutes at :03, skips if one just ran, and hands over to itself before the 6 hour limit', () => {
    const text = heartbeat()
    expect(text).toMatch(/permissions:\s+actions: write/)
    expect(text).toMatch(/\* 600 \+ 180/)
    expect(text).toMatch(/gh workflow run mind\.yml/)
    expect(text).toMatch(/gh workflow run heartbeat\.yml/)
    expect(text).toMatch(/-lt 240/)
    expect(text).toMatch(/timeout-minutes: 3[0-4]\d/)
  })

  it('keeps a restarter on a staggered cron', () => {
    expect(heartbeat()).toMatch(/cron: '\d-59\/30 \* \* \* \*'/)
  })
})

describe('templates/merge', () => {
  it('has a persona of its own for the owner to review', () => {
    const persona = readFileSync(join(root, 'merge', 'brain/persona.md'), 'utf8')
    expect(persona.trim().length).toBeGreaterThan(40)
  })
})

describe('templates/forkling-world watchdog (spec 14.3)', () => {
  const text = () => readFileSync(join(root, 'forkling-world', '.github/workflows/watchdog.yml'), 'utf8')

  it('checks every 30 minutes, only once the server address is set, so GitHub emails Roman when it fails', () => {
    expect(text()).toMatch(/cron: '\*\/30 \* \* \* \*'/)
    expect(text()).toMatch(/if: vars\.MIND_URL != ''/)
    expect(text()).toMatch(/MIND_URL: \$\{\{ vars\.MIND_URL \}\}/)
    expect(text()).toMatch(/workflow_dispatch:/)
  })

  it('reads only: no write permission and no secret', () => {
    expect(text()).toMatch(/contents: read/)
    expect(text()).not.toMatch(/contents: write|secrets\./)
  })

  it('runs watchdog.ts from the pinned engine release, without installing anything', () => {
    expect(text()).toMatch(/FORKLING_REF: v\d+\.\d+\.\d+\s/)
    expect(text()).toMatch(/sparse-checkout:\s+apps\/mind\/src\/watchdog\.ts/)
    expect(text()).toMatch(/node engine\/apps\/mind\/src\/watchdog\.ts "\$MIND_URL"/)
    expect(text()).not.toMatch(/pnpm install/)
  })

  it('does not run two at once', () => {
    expect(text()).toMatch(/concurrency:\s+group: watchdog\s+cancel-in-progress: false/)
  })
})

describe('templates/forkling-world validate (spec 11.1, 14.3)', () => {
  const text = () => readFileSync(join(root, 'forkling-world', '.github/workflows/validate.yml'), 'utf8')

  it('checks every pull request, at its head, against the pinned engine, in a real browser', () => {
    expect(text()).toMatch(/on:\s+pull_request:/)
    expect(text()).toMatch(/ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/)
    expect(text()).toMatch(/fetch-depth: 0/)
    expect(text()).toMatch(/ref: \$\{\{ env\.FORKLING_REF \}\}/)
    expect(text()).toMatch(/playwright install --with-deps chromium/)
    expect(text()).toMatch(/pnpm --filter @forkling\/mind validate-pr/)
    expect(text()).toMatch(/--branch "\$\{\{ github\.head_ref \}\}"/)
  })

  it('merges a work/ branch from this repository, after the check, and nothing else', () => {
    const merge = text().slice(text().indexOf('Merge a work that passed'))
    expect(merge).toMatch(/if: startsWith\(github\.head_ref, 'work\/'\) && github\.event\.pull_request\.head\.repo\.full_name == github\.repository/)
    expect(merge).toMatch(/gh pr merge "\$PR" --repo "\$GITHUB_REPOSITORY" --squash --delete-branch/)
    expect(text().match(/gh pr merge/g)).toHaveLength(1)
  })

  it('has only the permissions it needs, and no secret', () => {
    expect(text()).toMatch(/contents: write/)
    expect(text()).toMatch(/pull-requests: write/)
    expect(text()).not.toMatch(/secrets\./)
  })

  it('checks one pull request at a time and cancels an older run of it', () => {
    expect(text()).toMatch(/concurrency:\s+group: validate-\$\{\{ github\.event\.pull_request\.number \}\}\s+cancel-in-progress: true/)
  })
})

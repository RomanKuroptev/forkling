import { Forkling, forklingPackIssues, Goals, parseRequest, Place, type PlaceRequest, Project, repairPlaceJson, type SpeciesPack, WorkMeta } from '@forkling/schema'
import { starterPlaces } from '@forkling/sim'
import type { GalleryWork } from './galleryWall.ts'
import type { WorldRef } from './route.ts'

export interface LoadedWorld {
  ref: WorldRef
  /** The commit everything was read from. */
  sha: string
  /** When that commit was made: the moment the repo state describes. */
  committedAt: string | null
  forkling: Forkling
  pack: SpeciesPack
  /** `places/*.json`, in id order. Home and the Workshop when the world has none yet. */
  places: Place[]
  /** `requests/*.md` (spec 10.3), in id order: the place requests Merge has made, whatever their status. The open ones are staked plots. */
  requests: PlaceRequest[]
  /** The ids of the works in the repo (`works/<id>/meta.json`), in name order: what the Workshop's terminal lists. Their files are read when it opens. */
  workIds: string[]
  /** The ids of the works that have a thumbnail (`works/<id>/thumb.png`), in name order: a screen a work is installed on shows it. */
  workThumbs: string[]
  /** The finished works (status `shelf`), newest first: every one hangs on the gallery wall (spec 7.2, issue 291). */
  shelf: GalleryWork[]
  /** For each project on a screen (an exhibit `projects/<id>`), the repo path of the newest screenshot of its sessions: `projects/<id>/shots/<n>.png`. A project with none is absent. */
  projectShots?: Record<string, string>
  /** `mind/goals.json`, or empty for a world whose forkling has no mind yet. */
  goals: Goals
  /** What it has made, newest first. Only the latest few are read, and one that doesn't fit is left out, never an error. */
}

/** A file that didn't fit, and what is wrong with it, one line per problem. */
export interface Problem {
  file: string
  lines: string[]
}

export interface WorldError {
  kind: 'not-found' | 'rate-limited' | 'not-a-world' | 'invalid' | 'network'
  title: string
  message: string
  problems: Problem[]
}

export type LoadResult = { ok: true; world: LoadedWorld } | { ok: false; error: WorldError }

export interface LoadDeps {
  fetch: typeof fetch
  /** Species packs the viewer ships, by id. */
  species: Record<string, SpeciesPack>
}


/** A world with no places is shown as Home and the Workshop, as the body walks it (`bodyWorldFor`); one with places is left alone. */
export function placesOrStarter(places: Place[]): Place[] {
  return places.length > 0 ? places : starterPlaces()
}
/** The most places a world may have (spec 4.1). */
const MAX_PLACES = 64
/** The most requests read; the open ones are at most 2, so this is a ceiling, not a limit anyone meets. */
const MAX_REQUESTS = 24
/** The most work files read for the gallery wall: a year of works at a few a day. */
const MAX_WORKS = 400

class LoadFailure extends Error {
  constructor(readonly error: WorldError) {
    super(error.title)
  }
}

const zodLines = (error: { issues: { path: PropertyKey[]; message: string }[] }) => error.issues.map((i) => `${i.path.map(String).join('.') || 'file'}: ${i.message}`)

async function api<T>(deps: LoadDeps, ref: WorldRef, path: string): Promise<T> {
  let res: Response
  try {
    res = await deps.fetch(`https://api.github.com/repos/${ref.owner}/${ref.repo}/${path}`, {
      headers: { Accept: 'application/vnd.github+json' },
      // GitHub says max-age=60; revalidate so a push shows on the next refresh. A 304 doesn't count against the rate limit.
      cache: 'no-cache',
    })
  } catch {
    throw new LoadFailure({ kind: 'network', title: "Couldn't reach GitHub", message: 'Check your connection and refresh.', problems: [] })
  }
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset'))
    const when = reset ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString()}.` : ' Try again in a little while.'
    throw new LoadFailure({
      kind: 'rate-limited',
      title: 'GitHub needs a breather',
      message: `This browser has used up GitHub's hourly allowance for reading worlds.${when}`,
      problems: [],
    })
  }
  if (res.status === 404 || res.status === 422) {
    const what = ref.ref ? `branch "${ref.ref}" of ${ref.owner}/${ref.repo}` : `${ref.owner}/${ref.repo}`
    throw new LoadFailure({
      kind: 'not-found',
      title: 'No world here',
      message: `There's no public repository at ${what}.`,
      problems: [],
    })
  }
  if (!res.ok) {
    throw new LoadFailure({ kind: 'network', title: 'GitHub had a problem', message: `It answered ${res.status}. Refresh to try again.`, problems: [] })
  }
  return (await res.json()) as T
}

async function rawText(deps: LoadDeps, ref: WorldRef, sha: string, path: string): Promise<string> {
  const res = await deps.fetch(`https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${sha}/${path}`)
  if (!res.ok) throw new Error(`could not be downloaded (${res.status})`)
  return res.text()
}

async function raw(deps: LoadDeps, ref: WorldRef, sha: string, path: string): Promise<unknown> {
  const res = await deps.fetch(`https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${sha}/${path}`)
  if (!res.ok) throw new Error(`could not be downloaded (${res.status})`)
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new Error(`isn't valid JSON: ${(e as Error).message}`)
  }
}

/**
 * Reads a world from its public GitHub repo: the commit, the file list, then each file by commit SHA (which is
 * always fresh and isn't rate limited). Everything is validated, and every broken file is reported, not just the first.
 */
export async function loadWorld(ref: WorldRef, deps: LoadDeps): Promise<LoadResult> {
  try {
    const commit = await api<{ sha: string; commit?: { committer?: { date?: string } } }>(deps, ref, `commits/${encodeURIComponent(ref.ref ?? 'HEAD')}`)
    const tree = await api<{ tree: { path: string; type: string }[] }>(deps, ref, `git/trees/${commit.sha}?recursive=1`)
    const paths = tree.tree.filter((e) => e.type === 'blob').map((e) => e.path)

    if (!paths.includes('forkling.json')) {
      return fail({
        kind: 'not-a-world',
        title: 'Not a forkling world',
        message: `${ref.owner}/${ref.repo} has no forkling.json. Worlds are made from the forkling-world template.`,
        problems: [],
      })
    }

    const problems: Problem[] = []
    const forkling = await readFile(deps, ref, commit.sha, 'forkling.json', problems, (data) => {
      const parsed = Forkling.safeParse(data)
      if (!parsed.success) return { lines: zodLines(parsed.error) }
      const pack = deps.species[parsed.data.species]
      if (!pack) {
        return { lines: [`species: there is no "${parsed.data.species}" species pack (available: ${Object.keys(deps.species).join(', ')})`] }
      }
      const issues = forklingPackIssues(parsed.data, pack)
      return issues.length ? { lines: issues } : { value: { forkling: parsed.data, pack } }
    })

    // Optional: a world with no mind has no goals file.
    const goals = paths.includes('mind/goals.json')
      ? await readFile(deps, ref, commit.sha, 'mind/goals.json', problems, (data) => {
          const parsed = Goals.safeParse(data)
          return parsed.success ? { value: parsed.data } : { lines: zodLines(parsed.error) }
        })
      : {}

    // Places are read the way the mind reads them: one that does not fit is left out, never an error and never guessed at,
    // so the viewer and the mind always agree on which places exist.
    const placePaths = paths.filter((p) => /^places\/[^/]+\.json$/.test(p)).slice(0, MAX_PLACES)
    const places = (
      await Promise.all(
        placePaths.map(async (path) => {
          try {
            const parsed = Place.safeParse(repairPlaceJson(await raw(deps, ref, commit.sha, path)))
            return parsed.success ? parsed.data : null
          } catch {
            return null
          }
        }),
      )
    )
      .filter((p): p is Place => p !== null)
      .sort((a, b) => a.id.localeCompare(b.id))

    // Requests are read like places: one that does not fit, or whose id is not its file name, is left out and never an error.
    const requestPaths = paths.filter((p) => /^requests\/[^/]+\.md$/.test(p)).slice(0, MAX_REQUESTS)
    const requests = (
      await Promise.all(
        requestPaths.map(async (path) => {
          try {
            const request = parseRequest(await rawText(deps, ref, commit.sha, path))
            return request && `${request.id}.md` === path.slice('requests/'.length) ? request : null
          } catch {
            return null
          }
        }),
      )
    )
      .filter((r): r is PlaceRequest => r !== null)
      .sort((a, b) => a.id.localeCompare(b.id))

    // The finished works, read like requests (one that does not fit is left out): each hangs on the gallery wall.
    const workIds = paths.flatMap((p) => /^works\/([^/]+)\/meta\.json$/.exec(p)?.[1] ?? []).sort()
    const workThumbs = paths.flatMap((p) => /^works\/([^/]+)\/thumb\.png$/.exec(p)?.[1] ?? []).sort()
    const thumbs = new Set(workThumbs)
    const shelf = (
      await Promise.all(
        workIds.slice(-MAX_WORKS).map(async (id): Promise<GalleryWork | null> => {
          try {
            const parsed = WorkMeta.safeParse(await raw(deps, ref, commit.sha, `works/${id}/meta.json`))
            return parsed.success && parsed.data.status === 'shelf' && parsed.data.id === id ? { id, title: parsed.data.title, about: parsed.data.about, made: parsed.data.made, thumb: thumbs.has(id) } : null
          } catch {
            return null
          }
        }),
      )
    )
      .filter((w): w is GalleryWork => w !== null)
      .sort((a, b) => b.made.localeCompare(a.made) || a.id.localeCompare(b.id))

    // The newest screenshot of each project on a screen (spec v5 8.3). One that cannot be read, or has no picture, is left out.
    const shown = [...new Set(places.flatMap((pl) => pl.exhibits.flatMap((e) => (e.kind === 'project' && e.ref ? (/^projects\/([a-z0-9][a-z0-9-]*)$/.exec(e.ref)?.[1] ?? []) : []))))].slice(0, 8)
    const projectShots: Record<string, string> = {}
    await Promise.all(
      shown.map(async (id) => {
        try {
          const parsed = Project.safeParse(await raw(deps, ref, commit.sha, `projects/${id}/project.json`))
          if (!parsed.success || parsed.data.id !== id) return
          const newest = [...parsed.data.sessions].sort((a, b) => b.at.localeCompare(a.at)).find((s) => s.shot && paths.includes(`projects/${id}/${s.shot}`))
          if (newest?.shot) projectShots[id] = `projects/${id}/${newest.shot}`
        } catch {
          // No project file, or not JSON: the screen shows the title.
        }
      }),
    )

    if (problems.length > 0 || !forkling) {
      problems.sort((a, b) => (a.file === 'forkling.json' ? -1 : b.file === 'forkling.json' ? 1 : a.file.localeCompare(b.file)))
      return fail({
        kind: 'invalid',
        title: `${forkling?.forkling.name ?? 'This forkling'}'s world couldn't be loaded`,
        message: `Some files in ${ref.owner}/${ref.repo} don't fit the world format.`,
        problems,
      })
    }

    return {
      ok: true,
      world: {
        ref,
        sha: commit.sha,
        committedAt: commit.commit?.committer?.date ?? null,
        forkling: forkling.forkling,
        pack: forkling.pack,
        places: placesOrStarter(places),
        requests,
        workIds,
        workThumbs,
        shelf,
        projectShots,
        goals: goals ?? {},
      },
    }
  } catch (e) {
    if (e instanceof LoadFailure) return fail(e.error)
    throw e
  }
}

const fail = (error: WorldError): LoadResult => ({ ok: false, error })

async function readFile<T>(
  deps: LoadDeps,
  ref: WorldRef,
  sha: string,
  path: string,
  problems: Problem[],
  check: (data: unknown) => { value: T } | { lines: string[] },
): Promise<T | null> {
  let data: unknown
  try {
    data = await raw(deps, ref, sha, path)
  } catch (e) {
    problems.push({ file: path, lines: [(e as Error).message] })
    return null
  }
  const result = check(data)
  if ('lines' in result) {
    problems.push({ file: path, lines: result.lines })
    return null
  }
  return result.value
}

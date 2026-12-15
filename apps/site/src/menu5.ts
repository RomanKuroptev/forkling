import { esc } from './md.ts'

/**
 * The v5 menu (decided 10.7; the mockups Roman approved on 14 December 2026, `docs/spec/v5/look/mockups/menu-open-day20-phone.png`):
 * World, Quest, Logbook, Proposals, Workshop, Notes, Who am I, Past lives. It is the column of icons on a laptop and the start menu on
 * any screen. An entry is drawn only when its page is written in this build, so nothing in the menu is a dead link. Only for a world
 * with `v5.on`: every other world keeps the v4 menu, byte for byte.
 */

export type Menu5Key = 'world' | 'quest' | 'log' | 'props' | 'shop' | 'notes' | 'me' | 'past'

export interface Menu5Entry {
  key: Menu5Key
  label: string
  /** The page it opens, as a path from the site root. */
  path: string
  /** Other pages that belong under this entry: it is marked as the current one on them too. */
  also: readonly string[]
}

/** The eight, in the order of the mockup. `path` is null where this build has no such page. */
export function menu5(pages: { quest: boolean; proposals: boolean; about: boolean; page: boolean; past: boolean }): Menu5Entry[] {
  const all: (Omit<Menu5Entry, 'path'> & { path: string | null })[] = [
    { key: 'world', label: 'World', path: 'index.html', also: [] },
    { key: 'quest', label: 'Quest', path: pages.quest ? 'quest/' : null, also: [] },
    { key: 'log', label: 'Logbook', path: 'journal/', also: [] },
    { key: 'props', label: 'Proposals', path: pages.proposals ? 'proposals/' : null, also: [] },
    { key: 'shop', label: 'Workshop', path: 'workshop/', also: ['gallery/', 'projects/'] },
    { key: 'notes', label: 'Notes', path: 'notes/', also: [] },
    { key: 'me', label: 'Who am I', path: pages.about ? 'about/' : pages.page ? 'page/' : null, also: ['about/', 'page/'] },
    { key: 'past', label: 'Past lives', path: pages.past ? 'past/' : null, also: ['past/', 'v1/', 'v2/', 'archive/'] },
  ]
  return all.flatMap((e) => (e.path === null ? [] : [{ ...e, path: e.path }]))
}

const r = (x: number, y: number, w: number, h: number, fill: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`

/** The eight icons of the mockup: 16 by 16 pixels, drawn as rectangles with sharp edges. */
const ICONS5: Record<Menu5Key, string> = {
  world: r(1, 11, 14, 3, '#7fe3d8') + r(7, 4, 2, 7, '#8f5bff') + r(3, 3, 10, 2, '#ff71ce') + r(11, 1, 3, 3, '#fff27a'),
  quest: r(1, 3, 14, 10, '#39ff88') + r(2, 4, 12, 8, '#12042e') + r(7, 5, 2, 6, '#39ff88') + r(6, 6, 4, 1, '#39ff88') + r(6, 9, 4, 1, '#39ff88'),
  log: r(3, 1, 10, 14, '#fff') + r(3, 1, 2, 14, '#ff3fa4') + r(6, 4, 6, 1, '#8c1eff') + r(6, 7, 6, 1, '#8c1eff') + r(6, 10, 4, 1, '#8c1eff'),
  props: r(2, 2, 12, 12, '#fff27a') + r(4, 4, 8, 1, '#1a0b3b') + r(4, 7, 8, 1, '#1a0b3b') + r(9, 10, 4, 3, '#ff3fa4'),
  shop: r(2, 2, 12, 9, '#d8d8ff') + r(3, 3, 10, 7, '#12042e') + r(4, 5, 4, 1, '#39ff88') + r(4, 7, 6, 1, '#39ff88') + r(3, 13, 10, 2, '#d8d8ff'),
  notes: r(2, 2, 12, 9, '#fff') + r(3, 3, 10, 7, '#12042e') + r(4, 5, 6, 1, '#ff71ce') + r(4, 7, 4, 1, '#01cdfe') + r(4, 11, 3, 3, '#fff') + r(5, 10, 1, 1, '#fff'),
  me: r(3, 1, 3, 3, '#8c1eff') + r(10, 1, 3, 3, '#8c1eff') + r(2, 3, 12, 10, '#f4f0ff') + r(3, 4, 10, 8, '#12042e') + r(5, 6, 2, 2, '#39ff88') + r(9, 6, 2, 2, '#39ff88') + r(6, 9, 4, 1, '#39ff88'),
  past: r(3, 3, 10, 2, '#d8d8ff') + r(6, 1, 4, 2, '#d8d8ff') + r(4, 5, 8, 10, '#b48cff'),
}

/** One icon as a file of the site (`icons5/<key>.svg`): the pages show it as a background, as the v4 icons are. */
export const icon5Svg = (key: Menu5Key): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="32" height="32" shape-rendering="crispEdges">${ICONS5[key]}</svg>\n`
export const MENU5_KEYS = Object.keys(ICONS5) as Menu5Key[]

/** Whether a page (its `active` path) belongs under an entry. */
const isCurrent = (e: Menu5Entry, active: string): boolean => e.path === active || e.also.includes(active)

/**
 * The three pieces of a v5 page's frame: the column of icons, the start menu, and the name of the page for the taskbar. The taskbar
 * names the section, never one page's own title, which can be as long as a sentence and squeezed the start button on a phone: the
 * entry the page belongs under, else the section the build names (`section`: "Field notes"), else the page's title.
 */
export function menu5Html(entries: readonly Menu5Entry[], o: { root: string; active: string; title: string; section?: string | undefined }): { icons: string; menu: string; page: string } {
  const cur = (e: Menu5Entry) => (isCurrent(e, o.active) ? ' aria-current="page"' : '')
  const link = (e: Menu5Entry, cls: string) => `<a${cls ? ` class="${cls}"` : ''} href="${esc(o.root)}${esc(e.path)}"${cur(e)}><span class="m5-ic m5-${e.key}" aria-hidden="true"></span><span>${esc(e.label)}</span></a>`
  return {
    icons: entries.map((e) => link(e, 'icon')).join(''),
    menu: `<strong class="m5-bar">Merge 95</strong>${entries.map((e) => link(e, '')).join('')}`,
    page: entries.find((e) => isCurrent(e, o.active))?.label ?? o.section ?? o.title,
  }
}

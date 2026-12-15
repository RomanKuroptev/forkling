import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { formatProposal, type Power, type Proposal } from '@forkling/schema'
import { adapterKey, liveAdapters, testAdapterIds, type Adapter } from '../src/acts/adapter.ts'
import { draftAct, looksUtf16, textClaimsHuman, type ActDraft } from '../src/acts/draft.ts'
import { fakeAdapter } from '../src/acts/fake-adapter.ts'
import { outboxHash } from '../src/acts/hash.ts'
import { grantedAdapters, isGranted, syncPowers, syncPowersStep } from '../src/acts/powers.ts'
import { readActs, readPowers, readProposals, readProposalsChecked, readTools } from '../src/world.ts'

const NOW = '2026-12-10T10:00:00.000Z'
/** A trial's start: 30 days before its end, the longest trial the schema takes. */
const thirtyBefore = (endsOn: string) => new Date(Date.parse(`${endsOn}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10)
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

function world(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'acts-'))
  dirs.push(dir)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  return dir
}

const RUNNING = ['trial', 'review', 'kept', 'dropped', 'ended']
const V5_ON = JSON.stringify({ v5: { on: true } })
/** A proposal; one that reached a trial has `granted` (the needs at Roman's yes), the same as its needs unless given. */
const proposal = (id: string, state: Proposal['state'], needs: string[] = ['fake'], granted: string[] | undefined = RUNNING.includes(state) ? needs : undefined): Proposal => ({
  id,
  title: `Try ${id}`,
  want: 'I want to try a thing.',
  need: 'One fake account.',
  risk: 'Small.',
  measure: 'Acts sent, counted by the engine.',
  facts: [{ claim: 'The page says so.', url: 'https://example.com/a', quote: 'the page says so plainly', main: true }],
  needs,
  ...(granted ? { granted } : {}),
  opens: null,
  state,
  checks: 1,
  issue: 3,
  createdAt: '2026-12-01T10:00:00.000Z',
  sentAt: '2026-12-02T10:00:00.000Z',
  answeredAt: '2026-12-03T10:00:00.000Z',
  trial: RUNNING.includes(state) ? { startedOn: '2026-12-03', endsOn: '2027-01-02' } : null,
  review: null,
  endReason: null,
  history: [],
})

const power = (adapter: string, proposal: string, state: Power['state']): Power => ({ adapter, proposal, grantedAt: NOW, state, approvalsInARow: 0 })

describe('powers (decided 5.5)', () => {
  it('grants the needs of a proposal on trial', () => {
    expect(syncPowers([proposal('jam', 'trial')], [], NOW)).toEqual([power('fake', 'jam', 'trial')])
  })

  it('keeps them as kept, and revokes them on dropped, ended or no', () => {
    const granted = [power('fake', 'jam', 'trial')]
    expect(syncPowers([proposal('jam', 'kept')], granted, NOW)).toEqual([power('fake', 'jam', 'kept')])
    expect(syncPowers([proposal('jam', 'review')], granted, NOW)).toEqual([power('fake', 'jam', 'trial')])
    for (const state of ['dropped', 'ended', 'no'] as const) expect(syncPowers([proposal('jam', state)], granted, NOW)).toEqual([power('fake', 'jam', 'revoked')])
  })

  it('revokes a power whose proposal is gone', () => {
    expect(syncPowers([], [power('fake', 'jam', 'trial')], NOW)).toEqual([power('fake', 'jam', 'revoked')])
  })

  it('grants nothing for a proposal that is not on trial', () => {
    for (const state of ['draft', 'checking', 'returned', 'checked', 'waiting', 'later', 'failed', 'no'] as const) expect(syncPowers([proposal('jam', state)], [], NOW)).toEqual([])
  })

  it('leaves the adapter granted while another running trial holds it', () => {
    const powers = syncPowers([proposal('jam', 'dropped'), proposal('prints', 'trial')], [power('fake', 'jam', 'trial'), power('fake', 'prints', 'trial')], NOW)
    expect(powers).toEqual([power('fake', 'jam', 'revoked'), power('fake', 'prints', 'trial')])
    expect(isGranted(powers, 'fake')).toBe(true)
    expect(isGranted(syncPowers([proposal('jam', 'dropped')], [power('fake', 'jam', 'trial')], NOW), 'fake')).toBe(false)
  })

  it('keeps grantedAt and the count of approvals', () => {
    const before = { ...power('fake', 'jam', 'trial'), grantedAt: '2026-12-03T09:00:00.000Z', approvalsInARow: 4 }
    expect(syncPowers([proposal('jam', 'kept')], [before], NOW)).toEqual([{ ...before, state: 'kept' }])
  })

  it('never brings a revoked power back on its own', () => {
    expect(syncPowers([proposal('jam', 'trial')], [power('fake', 'jam', 'revoked')], NOW)).toEqual([power('fake', 'jam', 'revoked')])
  })

  it('grants only what was granted at the yes, never a need added after it (safety review of #527)', () => {
    expect(syncPowers([proposal('jam', 'trial', ['fake', 'other'], ['fake'])], [], NOW)).toEqual([power('fake', 'jam', 'trial')])
    expect(syncPowers([proposal('jam', 'trial', ['fake'], [])], [], NOW)).toEqual([])
    expect(syncPowers([{ ...proposal('jam', 'trial'), granted: undefined }], [], NOW)).toEqual([])
  })

  it('revokes a power no longer in granted', () => {
    expect(syncPowers([proposal('jam', 'trial', ['fake'], [])], [power('fake', 'jam', 'trial')], NOW)).toEqual([power('fake', 'jam', 'revoked')])
  })

  it('a proposal file keeps granted, and one without it still reads', () => {
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial', ['fake', 'other'], ['fake'])), 'proposals/old.md': formatProposal(proposal('old', 'waiting')) })
    expect(readFileSync(join(dir, 'proposals/old.md'), 'utf8')).not.toMatch(/granted/)
    expect(syncPowers(readProposals(dir), [], NOW)).toEqual([power('fake', 'jam', 'trial')])
  })

  it('syncPowersStep does nothing while v5 is off', () => {
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial')) })
    expect(syncPowersStep(dir, NOW)).toBe(false)
    expect(existsSync(join(dir, 'mind/powers.json'))).toBe(false)
  })

  it('writes mind/powers.json from the proposal files, and only when it changed', () => {
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial')), 'mind/config.json': V5_ON })
    expect(syncPowersStep(dir, NOW)).toBe(true)
    expect(readPowers(dir)).toEqual([power('fake', 'jam', 'trial')])
    expect(syncPowersStep(dir, '2026-12-11T10:00:00.000Z')).toBe(false)
    expect(grantedAdapters(readPowers(dir))).toEqual(['fake'])
  })
})

describe('the engine stop in readTools (decided 5.6)', () => {
  const tools = (cls: 'read' | 'act', id = 'fake') => JSON.stringify({ tools: [{ id, name: 'A thing', what: 'Can do a thing.', since: '2026-12-01', class: cls }] })
  const v5on = JSON.stringify({ v5: { on: true } })
  const granted = JSON.stringify([power('fake', 'jam', 'trial')])

  it('stops on any act entry while v5 is off, as in v4', () => {
    expect(() => readTools(world({ 'mind/tools.json': tools('act') }), { adapters: { fake: fakeAdapter() } })).toThrow(/class act/)
    expect(readTools(world({ 'mind/tools.json': tools('read') })).tools).toHaveLength(1)
  })

  it('under v5, passes an act entry only for an engine adapter that is granted', () => {
    const adapters = { fake: fakeAdapter() }
    expect(readTools(world({ 'mind/tools.json': tools('act'), 'mind/config.json': v5on, 'mind/powers.json': granted }), { adapters }).tools).toHaveLength(1)
  })

  it('under v5, stops on an act entry that is not an engine adapter', () => {
    expect(() => readTools(world({ 'mind/tools.json': tools('act', 'itch'), 'mind/config.json': v5on, 'mind/powers.json': JSON.stringify([power('itch', 'jam', 'trial')]) }), { adapters: { fake: fakeAdapter() } })).toThrow(/itch/)
  })

  it('under v5, stops on an act entry that is not granted, or whose power was revoked', () => {
    const adapters = { fake: fakeAdapter() }
    expect(() => readTools(world({ 'mind/tools.json': tools('act'), 'mind/config.json': v5on }), { adapters })).toThrow(/not granted/)
    expect(() => readTools(world({ 'mind/tools.json': tools('act'), 'mind/config.json': v5on, 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'revoked')]) }), { adapters })).toThrow(/not granted/)
  })

  it('under v5, stops on every act entry when no adapters are passed: the engine has none of its own', () => {
    expect(() => readTools(world({ 'mind/tools.json': tools('act'), 'mind/config.json': v5on, 'mind/powers.json': granted }))).toThrow(/not an engine adapter/)
  })
})

describe('the fake adapter is reachable only through injected dependencies (decided 5.9)', () => {
  it('is imported by no engine file outside tests and the fast-forward', () => {
    const src = fileURLToPath(new URL('../src', import.meta.url))
    const offenders: string[] = []
    const walk = (rel: string) => {
      for (const entry of readdirSync(join(src, rel), { withFileTypes: true })) {
        const path = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(path)
        else if (path.endsWith('.ts') && path !== 'acts/fake-adapter.ts' && !path.startsWith('fast-forward') && readFileSync(join(src, path), 'utf8').includes('fake-adapter')) offenders.push(path)
      }
    }
    walk('')
    expect(offenders).toEqual([])
  })
})

describe('a test adapter carries a mark (decided 5.9)', () => {
  const real = (id: string): Adapter => {
    const { test: _, ...rest } = fakeAdapter()
    return { ...rest, id }
  }

  it('the fake adapter is marked as a test adapter, and an adapter is not unless it says so', () => {
    expect(fakeAdapter().test).toBe(true)
    expect(real('upload').test).toBeUndefined()
    expect(testAdapterIds({ fake: fakeAdapter(), upload: real('upload') })).toEqual(['fake'])
    expect(testAdapterIds({})).toEqual([])
  })

  it('a power granted through a test adapter carries the mark, and another power does not', () => {
    const powers = syncPowers([proposal('jam', 'trial', ['fake', 'upload'])], [], NOW, { testAdapters: ['fake'] })
    expect(powers).toEqual([{ ...power('fake', 'jam', 'trial'), test: true }, power('upload', 'jam', 'trial')])
    expect(Object.keys(powers[1]!)).not.toContain('test')
    // Without the list (an engine that knows no test adapter) the file is as before the mark, key for key.
    expect(JSON.stringify(syncPowers([proposal('jam', 'trial')], [], NOW))).toBe(JSON.stringify([power('fake', 'jam', 'trial')]))
  })

  it('the mark stays through kept and revoked, and a power written before the mark is left as it is', () => {
    const marked = { ...power('fake', 'jam', 'trial'), test: true as const }
    expect(syncPowers([proposal('jam', 'kept')], [marked], NOW, { testAdapters: ['fake'] })).toEqual([{ ...marked, state: 'kept' }])
    expect(syncPowers([proposal('jam', 'dropped')], [marked], NOW)).toEqual([{ ...marked, state: 'revoked' }])
    expect(syncPowers([proposal('jam', 'trial')], [power('fake', 'jam', 'trial')], NOW, { testAdapters: ['fake'] })).toEqual([power('fake', 'jam', 'trial')])
  })

  it('syncPowersStep writes the mark from the adapters it is given, and the file reads back', () => {
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial')), 'mind/config.json': V5_ON })
    expect(syncPowersStep(dir, NOW, { fake: fakeAdapter() })).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, 'mind/powers.json'), 'utf8'))).toEqual([{ ...power('fake', 'jam', 'trial'), test: true }])
    expect(readPowers(dir)[0]!.test).toBe(true)
  })

  it('a live server\'s adapters can hold no test adapter: the list stops the start', () => {
    expect(liveAdapters([])).toEqual({})
    const upload = real('upload')
    expect(liveAdapters([upload])).toEqual({ upload })
    expect(() => liveAdapters([upload, fakeAdapter()])).toThrow(/"fake" is a test adapter/)
    expect(() => liveAdapters([upload, real('upload')])).toThrow(/twice/)
  })

  it('serve.ts takes its adapters only from liveAdapters', () => {
    const serve = readFileSync(fileURLToPath(new URL('../src/serve.ts', import.meta.url)), 'utf8')
    expect(serve).toMatch(/const adapters = liveAdapters\(\[[^\]]*\]\)/)
    // Every other mention of adapters in the server passes that one value on.
    const others = serve.split('\n').filter((l) => /\badapters\b/.test(l) && !/^\s*(\/\/|\*)/.test(l) && !l.includes('const adapters = liveAdapters('))
    for (const line of others) expect(line).toMatch(/\{ adapters \}/)
    expect(others.length).toBeGreaterThan(0)
  })
})

describe('the key (spec v5 4.1.2)', () => {
  it('is read from the environment by the adapter\'s variable, and only that', () => {
    const adapter: Adapter = { ...fakeAdapter(), keyEnv: 'FORKLING_ACT_KEY_FAKE' }
    expect(adapterKey(adapter, { FORKLING_ACT_KEY_FAKE: 'k1', OTHER: 'x' })).toBe('k1')
    expect(adapterKey(adapter, {})).toBeNull()
    expect(adapterKey(fakeAdapter(), { FORKLING_ACT_KEY_FAKE: 'k1' })).toBeNull()
  })
})

describe('draftAct (decided 5.1 to 5.3)', () => {
  const base = (extra: Record<string, string> = {}) =>
    world({
      'proposals/jam.md': formatProposal(proposal('jam', 'trial')),
      'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]),
      'projects/pocket-toy/index.html': '<p>toy</p>',
      'projects/pocket-toy/notes.md': 'notes',
      'mind/config.json': V5_ON,
      ...extra,
    })
  const draft = (over: Partial<ActDraft> = {}): ActDraft => ({ adapter: 'fake', targets: [{ place: 'jam-page', text: 'A small toy, made by Merge (an AI).' }], files: ['projects/pocket-toy/index.html'], link: null, ...over })
  const deps = { adapters: { fake: fakeAdapter() } }

  it('writes acts/<id>.json, copies the files to outbox/<id>/ and hashes the outbox', () => {
    const dir = base()
    const result = draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.act).toMatchObject({ id: 'jam-1', proposal: 'jam', adapter: 'fake', state: 'drafted', issue: null, results: [], files: ['projects/pocket-toy/index.html'] })
    expect(readFileSync(join(dir, 'outbox/jam-1/projects/pocket-toy/index.html'), 'utf8')).toBe('<p>toy</p>')
    expect(readActs(dir)).toEqual([result.act])
    expect(result.act.sha256).toBe(outboxHash(dir, result.act))
  })

  it('refuses an act for a proposal that is not a running trial', () => {
    const dir = base({ 'proposals/jam.md': formatProposal(proposal('jam', 'waiting')) })
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/trial/) })
    expect(draftAct({ dir, proposal: 'nope', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: false })
  })

  it('refuses, without saying there is no trial, while the trial file cannot be read, and past the date backstop', () => {
    const torn = base({ 'proposals/jam.md': 'not a proposal' })
    expect(draftAct({ dir: torn, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toEqual({ ok: false, reason: 'proposals/jam.md cannot be read just now' })
    const stale = base({ 'proposals/jam.md': formatProposal({ ...proposal('jam', 'trial'), trial: { startedOn: '2026-10-02', endsOn: '2026-11-01' } }) })
    expect(draftAct({ dir: stale, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toEqual({ ok: false, reason: "jam's trial ended more than 21 days ago" })
    expect(readActs(stale)).toEqual([])
  })

  it('refuses an adapter that is not an engine adapter, or not granted', () => {
    const dir = base({ 'mind/powers.json': '[]' })
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/not granted/) })
    expect(draftAct({ dir: base(), proposal: 'jam', draft: draft({ adapter: 'itch' }), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/no adapter/) })
    expect(draftAct({ dir: base(), proposal: 'jam', draft: draft(), nowIso: NOW, adapters: {} })).toMatchObject({ ok: false })
  })

  it('refuses an adapter granted for another trial only', () => {
    const dir = base({ 'proposals/prints.md': formatProposal(proposal('prints', 'trial', [])), 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]) })
    expect(draftAct({ dir, proposal: 'prints', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/not granted/) })
  })

  it('allows one open act per trial', () => {
    const dir = base()
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps }).ok).toBe(true)
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/open/) })
  })

  it('numbers a new act after a closed one', () => {
    const dir = base()
    const first = draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })
    if (!first.ok) throw new Error(first.reason)
    writeFileSync(join(dir, 'acts/jam-1.json'), JSON.stringify({ ...first.act, state: 'sent' }))
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: true, act: { id: 'jam-2' } })
  })

  it('takes files only from what Merge made, never its mind, its money or a secret', () => {
    const dir = base({ 'brain/budget.json': '{}', 'mind/state.json': '{}', '.env': 'KEY=1', 'works/w1/index.html': 'ok' })
    for (const file of ['brain/budget.json', 'mind/state.json', '.env', '../outside.txt', 'projects/../brain/budget.json', '/etc/passwd', 'projects\\pocket-toy\\index.html', 'projects/missing.html', 'projects/pocket-toy'])
      expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: [file] }), nowIso: NOW, ...deps }), file).toMatchObject({ ok: false })
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['works/w1/index.html'] }), nowIso: NOW, ...deps }).ok).toBe(true)
  })

  it('does nothing while v5 is off', () => {
    const dir = base({ 'mind/config.json': '{}' })
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/v5 is off/) })
    expect(existsSync(join(dir, 'acts'))).toBe(false)
    const none = base()
    rmSync(join(none, 'mind/config.json'))
    expect(draftAct({ dir: none, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps }).ok).toBe(false)
  })

  it('refuses a text or a file that claims to be human (autonomy rule 6)', () => {
    const dir = base({ 'projects/pocket-toy/about.md': 'Hello. I am a human who likes toys.', 'projects/pocket-toy/blob.bin': '\u0000I am a human' })
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ targets: [{ place: 'p', text: "I'm a person, honest." }] }), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/human/) })
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/about.md'] }), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/human/) })
    expect(existsSync(join(dir, 'acts'))).toBe(false)
    // A file that does not decode as text is not read as words.
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/blob.bin'] }), nowIso: NOW, ...deps }).ok).toBe(true)
  })

  it('never copies a link: to a file outside the world, a link folder on the way, or a link to a file inside (safety review of #527)', (ctx) => {
    const outside = world({ 'secret.env': 'KEY=1' })
    const dir = base()
    try {
      symlinkSync(join(outside, 'secret.env'), join(dir, 'projects/pocket-toy/key.txt'), 'file')
      symlinkSync(join(dir, 'projects/pocket-toy/index.html'), join(dir, 'projects/pocket-toy/again.html'), 'file')
      symlinkSync(outside, join(dir, 'projects/away'), 'junction')
    } catch {
      ctx.skip()
    }
    for (const file of ['projects/pocket-toy/key.txt', 'projects/pocket-toy/again.html', 'projects/away/secret.env'])
      expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: [file] }), nowIso: NOW, ...deps }), file).toMatchObject({ ok: false, reason: expect.stringMatching(/link/) })
    expect(existsSync(join(dir, 'acts'))).toBe(false)
  })

  it('refuses a file with a second name (a hard link), and a file over the limit before reading it', () => {
    const dir = base({ 'projects/pocket-toy/big.txt': 'x'.repeat(200) })
    linkSync(join(dir, 'projects/pocket-toy/notes.md'), join(dir, 'projects/pocket-toy/twin.md'))
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/twin.md'] }), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/hard link/) })
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/notes.md'] }), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/hard link/) })
    const small = { fake: { ...fakeAdapter(), limits: { ...fakeAdapter().limits, maxBytes: 100 } } }
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/big.txt'] }), nowIso: NOW, adapters: small })).toMatchObject({ ok: false, reason: expect.stringMatching(/200 bytes, over 100/) })
  })

  it('refuses an adapter the yes did not grant, even with a power on file', () => {
    const dir = base({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial', ['fake'], [])) })
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/not granted/) })
  })

  it('reads a text as a reader would see it: tags out, entities decoded', () => {
    expect(textClaimsHuman('I am a <b>human</b>.')).toBe(true)
    expect(textClaimsHuman('I am a &#104;uman.')).toBe(true)
    expect(textClaimsHuman('I&#39;m a&nbsp;person')).toBe(true)
    expect(textClaimsHuman('I am an <!-- hidden -->AI with a cat body.')).toBe(false)
    const dir = base({ 'projects/pocket-toy/page.html': '<p>Hi! I am a <em>human</em> who made this.</p>' })
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/page.html'] }), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/human/) })
  })

  it('refuses UTF-16 text, which the honesty check cannot read, unless the adapter carries binary files', () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('I am a human', 'utf16le')])
    expect(looksUtf16(utf16)).toBe(true)
    expect(looksUtf16(Buffer.from('I am a human', 'utf16le'))).toBe(true)
    expect(looksUtf16(Buffer.from('plain text'))).toBe(false)
    const dir = base()
    writeFileSync(join(dir, 'projects/pocket-toy/wide.txt'), utf16)
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/wide.txt'] }), nowIso: NOW, ...deps })).toMatchObject({ ok: false, reason: expect.stringMatching(/UTF-16/) })
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/wide.txt'] }), nowIso: NOW, adapters: { fake: { ...fakeAdapter(), binaryFiles: true } } }).ok).toBe(true)
  })

  it('holds the adapter\'s own limits and check', () => {
    const strict = { fake: { ...fakeAdapter(), limits: { ...fakeAdapter().limits, maxTargets: 1, maxFiles: 1 }, check: () => 'the fake place takes no links' } }
    const dir = base()
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ targets: [{ place: 'a', text: null }, { place: 'b', text: null }] }), nowIso: NOW, adapters: strict })).toMatchObject({ ok: false, reason: expect.stringMatching(/places/) })
    expect(draftAct({ dir, proposal: 'jam', draft: draft({ files: ['projects/pocket-toy/index.html', 'projects/pocket-toy/notes.md'] }), nowIso: NOW, adapters: strict })).toMatchObject({ ok: false, reason: expect.stringMatching(/files/) })
    expect(draftAct({ dir, proposal: 'jam', draft: draft(), nowIso: NOW, adapters: strict })).toMatchObject({ ok: false, reason: 'the fake place takes no links' })
    expect(existsSync(join(dir, 'acts'))).toBe(false)
  })
})

describe('outboxHash (decided 5.3)', () => {
  it('changes when a file, a target, the link or the adapter changes, and only then', () => {
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial')), 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]), 'projects/t/index.html': 'one', 'mind/config.json': V5_ON })
    const result = draftAct({ dir, proposal: 'jam', draft: { adapter: 'fake', targets: [{ place: 'p', text: 'hi' }], files: ['projects/t/index.html'], link: null }, nowIso: NOW, adapters: { fake: fakeAdapter() } })
    if (!result.ok) throw new Error(result.reason)
    const act = result.act
    const h = outboxHash(dir, act)
    expect(outboxHash(dir, { ...act, state: 'waiting', issue: 9 } as typeof act)).toBe(h)
    expect(outboxHash(dir, { ...act, targets: [{ place: 'p', text: 'hi!' }] })).not.toBe(h)
    expect(outboxHash(dir, { ...act, link: 'https://example.com/' })).not.toBe(h)
    expect(outboxHash(dir, { ...act, adapter: 'other' })).not.toBe(h)
    expect(outboxHash(dir, { ...act, proposal: 'other' })).not.toBe(h)
    expect(outboxHash(dir, { ...act, targets: [{ place: 'q', text: 'hi' }] })).not.toBe(h)
    expect(outboxHash(dir, { ...act, results: [{ place: 'p', address: 'x', at: NOW }], reason: 'r' } as typeof act)).toBe(h)
    writeFileSync(join(dir, 'outbox/jam-1/projects/t/index.html'), 'two')
    expect(outboxHash(dir, act)).not.toBe(h)
    rmSync(join(dir, 'outbox/jam-1/projects/t/index.html'))
    expect(outboxHash(dir, act)).not.toBe(h)
  })

  it('changes when a file is added to the outbox folder that the act does not list', () => {
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial')), 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]), 'projects/t/index.html': 'one', 'mind/config.json': V5_ON })
    const result = draftAct({ dir, proposal: 'jam', draft: { adapter: 'fake', targets: [{ place: 'p', text: null }], files: ['projects/t/index.html'], link: null }, nowIso: NOW, adapters: { fake: fakeAdapter() } })
    if (!result.ok) throw new Error(result.reason)
    const h = outboxHash(dir, result.act)
    writeFileSync(join(dir, 'outbox/jam-1/extra.txt'), 'sneaky')
    expect(outboxHash(dir, result.act)).not.toBe(h)
  })

  it('is null when the outbox holds a link, so a send can never follow one', (ctx) => {
    const outside = world({ 'secret.env': 'KEY=1' })
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('jam', 'trial')), 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]), 'projects/t/index.html': 'one', 'mind/config.json': V5_ON })
    const result = draftAct({ dir, proposal: 'jam', draft: { adapter: 'fake', targets: [{ place: 'p', text: null }], files: ['projects/t/index.html'], link: null }, nowIso: NOW, adapters: { fake: fakeAdapter() } })
    if (!result.ok) throw new Error(result.reason)
    try {
      symlinkSync(outside, join(dir, 'outbox/jam-1/away'), 'junction')
    } catch {
      ctx.skip()
    }
    expect(outboxHash(dir, result.act)).toBeNull()
  })
})

describe('powers: unreadable files and the date backstop', () => {
  const ended = (state: Proposal['state'], endsOn: string): Proposal => ({ ...proposal('jam', state), trial: { startedOn: thirtyBefore(endsOn), endsOn } })

  it('does not revoke at once the power of a proposal whose file is there but cannot be read; it starts the unreadable clock', () => {
    expect(syncPowers([], [power('fake', 'jam', 'trial')], NOW, { unreadable: ['jam'] })).toEqual([{ ...power('fake', 'jam', 'trial'), unreadableSince: NOW }])
    expect(syncPowers([], [power('fake', 'jam', 'kept')], NOW, { unreadable: ['jam'] })).toEqual([{ ...power('fake', 'jam', 'kept'), unreadableSince: NOW }])
  })

  it('revokes for good after 7 days unreadable in a row; a file that reads again clears the clock', () => {
    const since = '2026-12-03T10:00:01.000Z'
    const waiting = { ...power('fake', 'jam', 'trial'), unreadableSince: since }
    expect(syncPowers([], [waiting], NOW, { unreadable: ['jam'] })).toEqual([waiting])
    expect(syncPowers([], [{ ...waiting, unreadableSince: '2026-12-03T10:00:00.000Z' }], NOW, { unreadable: ['jam'] })).toEqual([power('fake', 'jam', 'revoked')])
    expect(syncPowers([proposal('jam', 'trial')], [waiting], NOW)).toEqual([power('fake', 'jam', 'trial')])
    // Revoked stays revoked when the file reads again.
    expect(syncPowers([proposal('jam', 'trial')], [power('fake', 'jam', 'revoked')], NOW)).toEqual([power('fake', 'jam', 'revoked')])
  })

  it('a file that is gone is no trial: revoked at once', () => {
    const dir = world({ 'mind/config.json': V5_ON, 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]), 'proposals/other.md': formatProposal(proposal('other', 'draft')) })
    syncPowersStep(dir, NOW)
    expect(readPowers(dir)).toEqual([power('fake', 'jam', 'revoked')])
  })

  for (const name of ['Enter-the-jam.md', 'jam.old.md', 'the jam.md', 'the_jam.md', 'JAM.md']) {
    it(`a running trial file renamed by hand to ${name} grants nothing: its power is revoked`, () => {
      const dir = world({ 'mind/config.json': V5_ON, 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]), [`proposals/${name}`]: formatProposal(proposal('jam', 'trial')) })
      expect(readProposals(dir)).toEqual([])
      expect(readProposalsChecked(dir)).toEqual({ proposals: [], unreadable: [], blind: false })
      syncPowersStep(dir, NOW)
      expect(readPowers(dir)).toEqual([power('fake', 'jam', 'revoked')])
      expect(syncPowers(readProposals(dir), [], NOW)).toEqual([])
    })
  }

  it('a file named for one id that holds another is not that proposal, and is unreadable for its own name', () => {
    const dir = world({ 'proposals/jam.md': formatProposal(proposal('other', 'trial')) })
    expect(readProposalsChecked(dir)).toEqual({ proposals: [], unreadable: ['jam'], blind: false })
    expect(readProposals(dir)).toEqual([])
  })

  it('a duplicate id across two files grants nothing for that id', () => {
    const dir = world({
      'mind/config.json': V5_ON,
      'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]),
      'proposals/jam.md': formatProposal(proposal('jam', 'trial')),
      'proposals/jam-copy.md': formatProposal(proposal('jam', 'trial')),
    })
    expect(readProposalsChecked(dir)).toEqual({ proposals: [], unreadable: ['jam-copy'], blind: false })
    syncPowersStep(dir, NOW)
    expect(readPowers(dir)).toEqual([power('fake', 'jam', 'revoked')])
  })

  it('truncated, a schema it does not fit, and a BOM are each unreadable, not gone', () => {
    const good = formatProposal(proposal('jam', 'trial'))
    for (const text of [good.slice(0, 60), good.replace('---\nid:', '---\nextra: 1\nid:'), `\uFEFF${good}`]) {
      const dir = world({ 'proposals/jam.md': text })
      expect(readProposalsChecked(dir)).toEqual({ proposals: [], unreadable: ['jam'], blind: false })
    }
  })

  it('revokes a power more than 3 x noAnswerDays after its trial ended, whatever the state says, and grants none from it', () => {
    for (const state of ['trial', 'review', 'kept'] as const) {
      expect(syncPowers([ended(state, '2026-11-18')], [power('fake', 'jam', 'trial')], NOW, { today: '2026-12-10' })).toEqual([power('fake', 'jam', 'revoked')])
      expect(syncPowers([ended(state, '2026-11-18')], [], NOW, { today: '2026-12-10' })).toEqual([])
      expect(syncPowers([ended(state, '2026-11-19')], [], NOW, { today: '2026-12-10' })).toHaveLength(1)
    }
  })

  it('syncPowersStep reads the files: an unreadable proposal keeps its power on its clock, a stale one loses it', () => {
    const dir = world({ 'mind/config.json': V5_ON, 'mind/powers.json': JSON.stringify([power('fake', 'jam', 'trial')]), 'proposals/jam.md': 'not a proposal' })
    expect(syncPowersStep(dir, NOW)).toBe(true)
    expect(readPowers(dir)).toEqual([{ ...power('fake', 'jam', 'trial'), unreadableSince: NOW }])
    expect(syncPowersStep(dir, NOW)).toBe(false)
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(ended('trial', '2026-11-01')))
    expect(syncPowersStep(dir, NOW)).toBe(true)
    expect(readPowers(dir)).toEqual([power('fake', 'jam', 'revoked')])
  })
})

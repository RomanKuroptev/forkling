import { describe, expect, it } from 'vitest'
import { checkedRepo, createLabelArgs, labelPlanLines, missingLabels, REPO_LABELS } from '../src/setup-labels.ts'

describe('setup-labels: the nine labels of a v5 world', () => {
  it('the four the server opens issues with and the five answers that are the owner\'s alone', () => {
    expect(REPO_LABELS.map((l) => l.name)).toEqual(['proposal', 'act', 'ledger', 'hints', 'yes', 'no', 'later', 'kept', 'dropped'])
  })

  it('each has a colour gh takes and one plain line GitHub takes', () => {
    for (const label of REPO_LABELS) {
      expect(label.color, label.name).toMatch(/^[0-9A-F]{6}$/)
      expect(label.description.length, label.name).toBeGreaterThan(10)
      expect(label.description.length, label.name).toBeLessThanOrEqual(100)
      expect(label.description, label.name).not.toMatch(/[\n@#]/)
    }
    expect(new Set(REPO_LABELS.map((l) => l.color)).size).toBe(REPO_LABELS.length)
  })

  it('creates only what is missing, whatever the case of the ones that are there', () => {
    expect(missingLabels([]).map((l) => l.name)).toHaveLength(9)
    expect(missingLabels(['bug', 'Yes', 'no', 'ledger']).map((l) => l.name)).toEqual(['proposal', 'act', 'hints', 'later', 'kept', 'dropped'])
    expect(missingLabels(REPO_LABELS.map((l) => l.name))).toEqual([])
  })

  it('one gh call a label, with the repo, the colour and the description as separate arguments', () => {
    expect(createLabelArgs('RomanKuroptev/merge', REPO_LABELS[4]!)).toEqual(['label', 'create', 'yes', '--repo', 'RomanKuroptev/merge', '--color', '0E8A16', '--description', 'Roman: go ahead.'])
  })

  it('takes only owner/name as the repo', () => {
    expect(checkedRepo('RomanKuroptev/merge')).toBe('RomanKuroptev/merge')
    for (const repo of ['merge', 'a/b/c', '--force', 'a/b --force', 'https://github.com/a/b', '']) expect(() => checkedRepo(repo), repo).toThrow(/owner\/name/)
  })

  it('says what it would create on a dry run, what it created, and when there is nothing to do', () => {
    const dry = labelPlanLines('o/r', ['proposal', 'act', 'ledger', 'hints', 'yes', 'no', 'later'], false)
    expect(dry[0]).toBe('Dry run. o/r lacks 2 of 9 labels; this would create:')
    expect(dry.slice(1, 3)).toEqual(['  kept      #006B75  Roman, after a trial: keep doing it.', '  dropped   #6A737D  Roman, after a trial: stop doing it.'])
    expect(dry.at(-1)).toBe('Run again with --apply to create them.')
    expect(labelPlanLines('o/r', [], true)[0]).toBe('Done. Created in o/r:')
    expect(labelPlanLines('o/r', [], true)).toHaveLength(10)
    expect(labelPlanLines('o/r', REPO_LABELS.map((l) => l.name), false)).toEqual(['o/r has all 9 labels. Nothing to do.'])
  })
})

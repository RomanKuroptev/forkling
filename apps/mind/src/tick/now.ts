import type { NowJson } from '@forkling/schema'
import { questSummary, type QuestSummary } from '@forkling/schema'
import { moodWords, placesRev } from '@forkling/sim'
import { readProjects } from '../builds/projects.ts'
import { readProposals } from '../world.ts'
import type { Tick } from './context.ts'

/** Decided 10.1: the quest numbers for `now.json`, from the one function the site build uses too. Null if the files cannot be read: `now.json` is never held back by them. */
export function nowQuest(t: Tick): QuestSummary | null {
  try {
    return questSummary(
      {
        forkling: { dayOne: t.forkling.dayOne, timezone: t.tz },
        credits: 'v5' in t.credits ? t.credits.credits : t.credits,
        proposals: readProposals(t.dir),
        projects: readProjects(t.dir).projects,
        goals: { today: t.goals.today, now: t.goals.now },
      },
      { ms: t.nowMs },
    )
  } catch {
    return null
  }
}

/** `now.json` as the tick leaves the world: the step in progress, the last thought line and the mood in words. */
export function buildNow(t: Tick): NowJson {
  const now = t.goals.now
  const step = now ? t.goals.today?.steps[now.index] : undefined
  const quest = t.config.v5.on ? nowQuest(t) : null
  return {
    updatedAt: t.nowIso,
    asleep: t.asleep,
    step: now && step ? { verb: step.verb, target: step.targetId ?? null, reason: step.reason, until: now.until } : null,
    thought: t.mind.thought?.recent.at(-1) ?? null,
    mood: moodWords({ mood: t.mood, energy: t.energy }),
    placesRev: placesRev(t.places),
    // Under v5 only (decided 8.2, 10.1): the plain line of the step in progress, and the quest numbers.
    ...(t.config.v5.on ? { plain: step?.plain ?? null, ...(quest ? { quest } : {}) } : {}),
  }
}

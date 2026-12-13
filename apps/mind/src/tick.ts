import { thoughtDue } from '@forkling/sim'
import { paceAhead } from './budget.ts'
import { advance } from './tick/advance.ts'
import { applyDecision } from './tick/apply-decision.ts'
import { finishStep } from './tick/apply-step.ts'
import type { TickDeps, TickOutcome, TickResult } from './tick/context.ts'
import { createTick } from './tick/create.ts'
import { feel, wake } from './tick/feel.ts'
import { buildNow } from './tick/now.ts'
import { settleJobs } from './tick/jobs.ts'
import { thoughtTick } from './tick/thought.ts'
import { workStep } from './tick/work.ts'
import { installStep } from './tick/install.ts'
import { expandStep, finishConstruction } from './tick/expand.ts'
import { fallbackStep } from './tick/fallback.ts'
import { foundStep } from './tick/found.ts'
import { lifecycleStep } from './tick/lifecycle.ts'
import { revisitStep } from './tick/revisit.ts'
import { tendStep } from './tick/tend.ts'
import { noteStep } from './tick/mind-step.ts'
import { route } from './tick/route.ts'
import { boredomStep } from './tick/boredom.ts'
import { logTick } from './ticklog.ts'
import { findNotes, replyStep } from './tick/notes.ts'
import { requestStatusStep } from './tick/requests.ts'
import { toolStep } from './tick/tools.ts'
import { reflectionStep } from './tick/reflection.ts'
import { pricesStep } from './tick/prices.ts'
import { goalReviewStep, weeklyStep } from './tick/weekly.ts'
import { sleepRewriteStep } from './tick/sleep.ts'
import { think } from './tick/think.ts'
import { visitStep } from './tick/visits.ts'
import { morningStep, tripStep } from './tick/wander.ts'
import { writeWorld } from './tick/write.ts'
import { runV5, V5_INTAKE, V5_WORK, writeV5 } from './tick/v5-seams.ts'

export type { TickDeps, TickOutcome, TickResult }

/**
 * One tick of a forkling's mind: replay the body to now, see whether anything is surprising, think only if so, check
 * the answer, and write the new state. Pure with respect to everything but the world directory and the injected model.
 * Each step lives in `tick/` and reads and writes the shared `Tick`; the order here is the order things happen.
 */
export async function runTick(dir: string, deps: TickDeps): Promise<TickOutcome> {
  const t = createTick(dir, deps)
  finishConstruction(t)
  lifecycleStep(t)
  settleJobs(t)
  // Notes the world has gained are found as Merge comes upon them (spec 2.2, step 3; 10.1). Code only.
  findNotes(t)
  // Visits the viewer counted since the last tick are added to the day (issue #422). Code only.
  visitStep(t)
  // A status Roman set on one of Merge's requests is a stream event (spec v4 8). Code only.
  requestStatusStep(t)
  // A tool Roman added to mind/tools.json is announced once (spec v4 8). Code only.
  toolStep(t)
  // Spec v5, only while the switch is on: what arrived since the last tick (labels, comments, check results, hints, ledger). Code only.
  await runV5(t, V5_INTAKE)
  fallbackStep(t)
  finishStep(t)
  route(t)
  await morningStep(t)
  // Waking resets energy before anything thinks this tick, so the morning plan is made rested, not with last night's energy.
  // After morningStep, which keeps the mood at wake from before the reset for the spiral warning.
  wake(t)
  await tripStep(t)
  await noteStep(t)
  await workStep(t)
  await tendStep(t)
  await revisitStep(t)
  expandStep(t)
  await foundStep(t)
  await replyStep(t)
  // Spec v5, only while the switch is on: the work of a v5 step that landed (propose, the map, field notes, acts).
  await runV5(t, V5_WORK)
  installStep(t)
  // The loop's own thought tick (spec 2.2); the Actions tick has none. It writes only to the stream.
  if (deps.thoughts && thoughtDue({ timezone: t.tz, nowMs: t.nowMs, asleep: t.asleep, paceAhead: paceAhead(t.budget, t.today, t.credits), thought: t.mind.thought })) await thoughtTick(t)
  // Reflection (spec 9.3) runs on its own clock, after the thought tick has added its scores; it too is the loop's alone.
  await reflectionStep(t)
  // The weekly review (spec 9.5) is on Sunday at 20:00, by its own clock.
  await weeklyStep(t)
  // The long goal is looked at again every 3 days, between the Sundays.
  await goalReviewStep(t)
  // The prices of the allowance are set again from the ledger on Sundays.
  pricesStep(t)
  await think(t)
  await sleepRewriteStep(t)
  applyDecision(t)
  advance(t)
  feel(t)
  boredomStep(t)
  // The credit back-off (Roman, 21 Nov) is kept in the mind state, so a restarted server goes on waiting and /health can read it.
  if (deps.credit) {
    const credit = deps.credit.state()
    if (credit) t.mind.credit = { ...credit }
    else delete t.mind.credit
  }
  const world = writeWorld(t)
  // Spec v5: the quest's files the steps changed (only while the switch is on, so nothing here while it is off).
  const v5Written = writeV5(t)
  const result = logTick(t, v5Written.length > 0 ? { ...world, changed: true, written: [...world.written, ...v5Written], summary: world.summary || 'sync' } : world)
  return { ...result, now: buildNow(t), places: t.places }
}

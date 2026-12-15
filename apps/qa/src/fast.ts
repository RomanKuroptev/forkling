import type { Check } from './run/check.ts'
import { v5PagesCheck } from './pages/v5.ts'
import { sourceListChecks } from './sources/checks.ts'
import { fixtureOpensCheck } from './world/fixture-opens.ts'
import { viewerRandomCheck } from './world/viewer-random.ts'

// The PR tier (`pnpm qa fast`): free, no network, no key. Each lane adds its checks here; every check has a
// planted test that makes it fail.
export const fastChecks: Check[] = [...sourceListChecks, viewerRandomCheck, v5PagesCheck, fixtureOpensCheck]

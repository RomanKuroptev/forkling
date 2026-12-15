import type { ActResult, SendableAct } from '@forkling/schema'
import { AdapterRefused, type Adapter, type OutboxFile } from './adapter.ts'

/**
 * The fake adapter (spec v5 4.3, decided 5.9): it proves the frame and sends nothing anywhere. Only tests and fast-forward runs import it
 * and pass it in `TickDeps.adapters`; no engine file does, and a test pins that. Each "send" is recorded in `sent`, and the address of
 * what it made is `fake://<place>/<act id>`.
 */
export interface FakeAdapter extends Adapter {
  /** Every send, in order: the act, the file paths and whether a key was given. */
  sent: { act: SendableAct; files: string[]; bytes: Uint8Array[]; hadKey: boolean }[]
}

/** `failWith` throws a plain error (it may have gone out: `unknown`); `refuseWith` throws `AdapterRefused` (it did not: `failed`). */
export function fakeAdapter(o: { failWith?: string; refuseWith?: string; at?: () => string } = {}): FakeAdapter {
  const sent: FakeAdapter['sent'] = []
  return {
    id: 'fake',
    test: true,
    describe: 'Sends an act to a pretend place that only the tests can see.',
    limits: { maxTargets: 10, maxFiles: 20, maxBytes: 5_000_000, perDay: 5 },
    keyEnv: null,
    check: () => null,
    sent,
    async send(act: SendableAct, files: readonly OutboxFile[], key: string | null): Promise<ActResult[]> {
      if (o.refuseWith) throw new AdapterRefused(o.refuseWith)
      if (o.failWith) throw new Error(o.failWith)
      sent.push({ act, files: files.map((f) => f.path), bytes: files.map((f) => f.bytes), hadKey: key !== null })
      const at = o.at ? o.at() : new Date().toISOString()
      return act.targets.map((t) => ({ place: t.place, address: `fake://${t.place}/${act.id}`, at }))
    },
  }
}

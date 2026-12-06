// The live events sent to open pages (`GET /api/live`), through the LiveHub. Each module announces
// the changes of its own repositories by wrapping them (`announcing`) in its wiring; this is the
// part they share: publishing without failing the write, and knowing when nobody listens.
import type { LiveEvent } from '@shared/types/platform'
import type { Job, JobsRepo, LiveAudience, LiveEventsGateway } from '../ports'

/** After a publish finds no browser connected, frequent events such as progress are held this long. */
export const NO_LISTENER_PAUSE_MS = 30_000

/**
 * Until when no member listens, kept per isolate: the reports of one node all reach the same
 * DownloaderHub, so they are thinned together.
 */
let quietUntil = 0

/** Forgets whether anyone listens; tests start from nothing. */
export function resetLiveListeners() {
  quietUntil = 0
}

/** Whether members may be listening: false for a while after a publish found none connected. */
export function membersListening(now: number): boolean {
  return now >= quietUntil
}

/** Publishes an event and never fails the write that caused it. */
export async function publishLive(live: LiveEventsGateway, event: LiveEvent, audience: LiveAudience, now: number) {
  try {
    const { listeners } = await live.publish(event, audience)
    if (audience === 'members') quietUntil = listeners === 0 ? now + NO_LISTENER_PAUSE_MS : 0
  } catch (error) {
    console.warn(JSON.stringify({ event: 'live.publish.failed', type: event.type, error: String(error) }))
  }
}

/**
 * Wraps the repository so the listed methods announce themselves after they ran, with what
 * `announce` makes of their arguments and result.
 */
export function announcing<R extends object, K extends keyof R>(
  repo: R,
  methods: readonly K[],
  announce: (method: K, args: unknown[], result: unknown) => Promise<void>,
): R {
  const wrapped = { ...repo }
  for (const method of methods) {
    const original = repo[method] as (...args: unknown[]) => Promise<unknown>
    wrapped[method] = (async (...args: unknown[]) => {
      const result = await original.apply(repo, args)
      await announce(method, args, result)
      return result
    }) as R[K]
  }
  return wrapped
}

/** Jobs that tell administrators when a storage scan was queued or moved on. */
export function withLiveJobs(repo: JobsRepo, live: LiveEventsGateway | undefined): JobsRepo {
  if (!live) return repo
  return announcing(repo, ['insert', 'claim', 'requeue', 'finish'] as const, async (method, args, result) => {
    const job = (method === 'insert' ? result && args[0] : result) as Job | null | false
    if (job && job.kind === 'storage_scan') {
      await publishLive(live, { type: 'storage-scan.changed', id: job.id }, 'admins', Date.now())
    }
  })
}

import { MusicProviderError } from './ports'

/**
 * How long to wait before asking again after MusicBrainz says it is busy, which it does every few
 * requests even at its one-a-second rate. An answer still missing after these is given up for this run.
 */
export const BUSY_BACKOFF_MS = [2_000, 5_000]

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Asks MusicBrainz, waiting and asking again while it is busy; null when it stays unreachable. */
export async function askWhileBusy<T>(
  ask: () => Promise<T>,
  pause: (ms: number) => Promise<void> = sleep,
): Promise<T | null> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await ask()
    } catch (error) {
      if (!(error instanceof MusicProviderError)) throw error
      const wait = BUSY_BACKOFF_MS[attempt]
      if (wait === undefined) return null
      await pause(wait)
    }
  }
}

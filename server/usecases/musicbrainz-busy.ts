import { MusicProviderError } from '@server/modules/metadata'

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Asks MusicBrainz once; null when it cannot answer, so the run moves on and a later run asks
 * again. AirMeta saying it is busy (MetadataBusyError) is not swallowed: it stops the run, and the
 * shared cooldown decides when background work reads again.
 */
export async function askOnce<T>(ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask()
  } catch (error) {
    if (!(error instanceof MusicProviderError)) throw error
    return null
  }
}

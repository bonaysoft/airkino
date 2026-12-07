import { MusicProviderError } from '../ports'

export async function askOnce<T>(ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask()
  } catch (error) {
    if (!(error instanceof MusicProviderError)) throw error
    return null
  }
}

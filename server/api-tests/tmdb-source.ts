import { env } from 'cloudflare:test'
import { createDeps } from '@server/composition'
import type { MediaSourceInput } from '@shared/types/metadata'

/** A TMDB source as an administrator saves it: read directly, with their own key unless `input` says otherwise. */
export function addTmdbSource(input: Partial<MediaSourceInput> = {}) {
  return createDeps(env).mediaSourcesRepo.create({
    kind: 'tmdb',
    description: 'TMDB',
    credentials: { apiKey: 'tmdb-test' },
    options: { connection: 'direct', language: 'en-US' },
    enabled: true,
    ...input,
  })
}

import { MetadataBusyError } from '@server/kernel/errors'
import type { FilmIdMap, MetadataCloud, TmdbTitleRef } from '../ports'

interface IdsAnswer {
  tmdb?: { kind?: unknown; id?: unknown } | null
}

function toTitle(body: IdsAnswer | null): TmdbTitleRef | null | undefined {
  if (!body || typeof body !== 'object') return undefined
  const tmdb = body.tmdb
  if (tmdb === null) return null
  if (!tmdb || (tmdb.kind !== 'movie' && tmdb.kind !== 'tv') || typeof tmdb.id !== 'number') return undefined
  return { kind: tmdb.kind, tmdbId: tmdb.id }
}

/**
 * AirMeta's `GET /v1/ids/{douban|letterboxd}/film/{id}`, read through its batch endpoint: the TMDB
 * film or series a Douban subject or a Letterboxd film is. A 503 is a film AirMeta is still
 * matching, asked again at a later run; a 429 is AirMeta's budget spent, which stops the read as
 * `MetadataBusyError` so that its caller pauses rather than counting every film as pending.
 */
export function createAirMetaFilmIds(cloud: Pick<MetadataCloud, 'batch'>): FilmIdMap {
  return {
    async match(queries, options) {
      if (queries.length === 0) return []
      const results = await cloud.batch(
        queries.map((query) => ({ provider: 'ids', path: `${query.source}/film/${encodeURIComponent(query.id)}` })),
        options,
      )
      const busy = results.filter((result) => result.status === 429)
      if (busy.length > 0) {
        throw new MetadataBusyError(Math.max(...busy.map((result) => result.retryAfterSeconds ?? 60)))
      }
      return results.map((result) => (result.status === 200 ? toTitle(result.body as IdsAnswer | null) : undefined))
    },
  }
}

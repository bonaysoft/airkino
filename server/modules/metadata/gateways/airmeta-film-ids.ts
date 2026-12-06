import { MetadataBusyError, ResourceUpstreamError } from '@server/kernel/errors'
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
 * film or series a Douban subject or a Letterboxd film is. Only a 503 AirMeta answered for an id
 * is a film it is still matching, asked again at a later run. A 429 is AirMeta's budget spent,
 * which stops the read as `MetadataBusyError` so that its caller pauses. A batch AirMeta did not
 * answer, or an id it answered with any other error, fails the read, so that a caller keeps what
 * it had rather than counting every film as pending.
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
      const failed = results.find((result) => result.unanswered || (result.status !== 200 && result.status !== 503))
      if (failed) {
        throw new ResourceUpstreamError(
          failed.unanswered
            ? `AirMeta could not be reached to match films (${failed.status}).`
            : `AirMeta could not match a film (${failed.status}).`,
        )
      }
      return results.map((result) => (result.status === 200 ? toTitle(result.body as IdsAnswer | null) : undefined))
    },
  }
}

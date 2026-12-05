import type { MetadataCloud, MusicIdMap, MusicIdMatch, MusicIdQuery } from '@server/usecases/ports'

interface IdsAnswer {
  musicbrainz?: { recording?: unknown; releaseGroup?: unknown; artist?: unknown } | null
  title?: unknown
  artist?: unknown
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : null)

function toMatch(body: IdsAnswer | null): MusicIdMatch | undefined {
  if (!body || typeof body !== 'object') return undefined
  const ids = body.musicbrainz
  const musicbrainz =
    ids && typeof ids === 'object'
      ? { recording: text(ids.recording), releaseGroup: text(ids.releaseGroup), artist: text(ids.artist) }
      : null
  return { musicbrainz, title: text(body.title), artist: text(body.artist) }
}

/**
 * AirMeta's `GET /v1/ids/{source}/{type}/{id}`, read through its batch endpoint: which MusicBrainz
 * recording, release group and artist a Deezer, Spotify or Apple Music item is. A title and artist,
 * when given, help AirMeta match an item it has not seen.
 */
export function createAirMetaMusicIds(cloud: Pick<MetadataCloud, 'batch'>): MusicIdMap {
  return {
    async match(queries: MusicIdQuery[], options) {
      if (queries.length === 0) return []
      const results = await cloud.batch(
        queries.map((query) => {
          const hints = new URLSearchParams()
          if (query.title) hints.set('title', query.title)
          if (query.artist) hints.set('artist', query.artist)
          const search = hints.size > 0 ? `?${hints}` : ''
          return {
            provider: 'ids',
            path: `${query.source}/${query.type}/${encodeURIComponent(query.id)}${search}`,
          }
        }),
        options,
      )
      return results.map((result) => {
        if (result.status === 404) return null
        if (result.status !== 200) return undefined
        return toMatch(result.body as IdsAnswer | null)
      })
    },
  }
}

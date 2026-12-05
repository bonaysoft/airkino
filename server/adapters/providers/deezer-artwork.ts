import type {
  AlbumArtworkQuery,
  ArtistArtworkQuery,
  MetadataCloud,
  MetadataRead,
  MetadataReadResult,
  MusicArtwork,
  MusicArtworkProvider,
} from '@server/usecases/ports'
import { sameMusicName } from '@shared/music-names'

// Deezer's own artist matches, of which the best known is the photo.
const MAX_DEEZER_CANDIDATES = 3
const SEARCH_LIMIT = 10

interface DeezerAlbum {
  title?: string
  cover_big?: string
  cover_xl?: string
  artist?: { name?: string }
}

interface DeezerArtist {
  name?: string
  nb_fan?: number
  picture_big?: string
  picture_xl?: string
}

/** Deezer marks an album or artist without art with an empty image hash: `/images/cover//`. */
function realImage(url: string | undefined): url is string {
  return Boolean(url) && !/\/images\/(cover|artist)\/\//.test(url as string)
}

/** A Deezer answer's items, or undefined when the read failed (Deezer reports errors with a 200). */
function items<T>(result: MetadataReadResult | undefined): T[] | undefined {
  if (result?.status !== 200) return undefined
  const body = result.body as { data?: unknown; error?: unknown } | null
  if (!body || body.error || !Array.isArray(body.data)) return undefined
  return body.data as T[]
}

/** A phrase for Deezer's advanced search, which cannot carry a double quote. */
const quoted = (value: string) => `"${value.replaceAll('"', ' ').trim()}"`

function searchRead(kind: 'album' | 'artist', q: string, limit = SEARCH_LIMIT): MetadataRead {
  const query = new URLSearchParams({ q, limit: String(limit) })
  return { provider: 'deezer', path: `search/${kind}?${query}` }
}

/** The first Deezer album with this title by this artist that has a cover. */
function matchAlbum(album: AlbumArtworkQuery, found: DeezerAlbum[]): MusicArtwork | null {
  const match = found.find(
    (candidate) =>
      realImage(candidate.cover_xl) &&
      sameMusicName(candidate.title, album.title) &&
      sameMusicName(candidate.artist?.name, album.artist),
  )
  if (!match?.cover_xl) return null
  return { imageUrl: match.cover_xl, thumbnailUrl: realImage(match.cover_big) ? match.cover_big : match.cover_xl }
}

/** Among Deezer artists, the one with the artist's name and the most fans, when it has a photo. */
function matchArtist(name: string, found: DeezerArtist[]): MusicArtwork | null {
  const best = found
    .filter((candidate) => sameMusicName(candidate.name, name))
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0]
  if (!best || !realImage(best.picture_xl)) return null
  return { imageUrl: best.picture_xl, thumbnailUrl: realImage(best.picture_big) ? best.picture_big : best.picture_xl }
}

/**
 * Deezer's official album covers and artist photos, read through AirMeta's batch endpoint. An
 * album is first looked for by an advanced search on its artist and title and then by a plain
 * search; either way only an album with the same title by the same artist counts.
 */
export function createDeezerArtwork(cloud: Pick<MetadataCloud, 'batch'>): MusicArtworkProvider {
  return {
    async albumCovers(albums, options) {
      const results: (MusicArtwork | null | undefined)[] = albums.map(() => undefined)
      const requests = albums.flatMap<{ index: number; linked: boolean; read: MetadataRead }>((album, index) => {
        const linked = /^\d+$/.test(album.deezerAlbumId ?? '')
        if (linked) return [{ index, linked, read: { provider: 'deezer', path: `album/${album.deezerAlbumId}` } }]
        if (album.artist && album.title) {
          return [
            { index, linked, read: searchRead('album', `artist:${quoted(album.artist)} album:${quoted(album.title)}`) },
          ]
        }
        results[index] = null
        return []
      })
      if (requests.length === 0) return results

      const advanced = await cloud.batch(
        requests.map(({ read }) => read),
        options,
      )
      const retry: number[] = []
      requests.forEach(({ index, linked }, position) => {
        if (linked) {
          const answer = advanced[position]
          if (answer?.status === 404) results[index] = null
          if (answer?.status === 200 && answer.body && !(answer.body as { error?: unknown }).error) {
            const { cover_xl, cover_big } = answer.body as DeezerAlbum
            results[index] = realImage(cover_xl)
              ? { imageUrl: cover_xl, thumbnailUrl: realImage(cover_big) ? cover_big : cover_xl }
              : null
          }
          return
        }
        const found = items<DeezerAlbum>(advanced[position])
        const match = found ? matchAlbum(albums[index] as AlbumArtworkQuery, found) : null
        if (match) results[index] = match
        else if (found) retry.push(index)
      })
      if (
        options?.singleBatch ||
        retry.length === 0 ||
        advanced.some((answer) => answer.retryAfterSeconds !== undefined)
      )
        return results

      const plain = await cloud.batch(
        retry.map((index) => {
          const album = albums[index] as AlbumArtworkQuery
          return searchRead('album', `${album.artist} ${album.title}`)
        }),
      )
      retry.forEach((index, position) => {
        const found = items<DeezerAlbum>(plain[position])
        if (found) results[index] = matchAlbum(albums[index] as AlbumArtworkQuery, found)
      })
      return results
    },

    async artistPhotos(artists, options) {
      const reads = artists.map((artist) => {
        const ids = (artist.deezerIds ?? []).filter((id) => /^\d+$/.test(id)).slice(0, MAX_DEEZER_CANDIDATES)
        return ids.length
          ? ids.map((id): MetadataRead => ({ provider: 'deezer', path: `artist/${id}` }))
          : [searchRead('artist', artist.name, 5)]
      })
      const answers = await cloud.batch(reads.flat(), options)
      let offset = 0
      return artists.map((artist: ArtistArtworkQuery, index) => {
        const count = (reads[index] as MetadataRead[]).length
        const own = answers.slice(offset, offset + count)
        offset += count
        if (artist.deezerIds?.length) {
          const found = own.flatMap((answer) =>
            answer.status === 200 && answer.body && !(answer.body as { error?: unknown }).error
              ? [answer.body as DeezerArtist]
              : [],
          )
          return found.length || own.length === 0 ? matchArtist(artist.name, found) : undefined
        }
        const found = items<DeezerArtist>(own[0])
        return found ? matchArtist(artist.name, found) : undefined
      })
    },
  }
}

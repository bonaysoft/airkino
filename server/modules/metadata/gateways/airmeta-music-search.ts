import type { MusicAlbumSearchItem, MusicArtistSearchItem, MusicSongSearchItem } from '@shared/types/metadata'
import { type MetadataReadOptions, MusicProviderError, type MusicSearchInput } from '../ports'
import { AIRMETA_ORIGIN, throwIfMetadataBusy } from './metadata-cloud'

interface Artwork {
  imageUrl: string | null
  thumbnailUrl: string | null
  fallbackImageUrl: string | null
}

interface Album extends Artwork {
  releaseGroup: string
  title: string
  artist: string
  artists: { mbid: string; name: string }[]
  firstReleaseDate: string | null
  primaryType: string | null
  secondaryTypes: string[]
}

interface Artist extends Omit<MusicArtistSearchItem, 'mediaKey' | 'photoUrl'> {
  mbid: string
  imageUrl: string | null
  thumbnailUrl: string | null
}

interface Song extends Artwork {
  recording: string
  title: string
  artists: { mbid: string; name: string }[]
  length: number | null
  disambiguation: string | null
  album: { releaseGroup: string; title: string; year: string | null } | null
}

function albumKey(id: string) {
  return `musicbrainz:release-group:${id}`
}

export function createAirMetaMusicSearch(origin = AIRMETA_ORIGIN, fetchImpl: typeof fetch = fetch) {
  async function read<T>(
    group: 'albums' | 'artists' | 'recordings',
    query: URLSearchParams,
    options?: MetadataReadOptions,
  ) {
    const url = new URL(`/api/music/${group}?${query}`, origin)
    const timeout = AbortSignal.timeout(15_000)
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    })
    await throwIfMetadataBusy(response, url, origin)
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 422)
        throw new MusicProviderError('Invalid music search query.', 400, 'INVALID_SEARCH_QUERY')
      throw new MusicProviderError(`Music search could not be read (${response.status})`, 502, 'MUSIC_SEARCH_FAILED')
    }
    return (await response.json()) as {
      items: T[]
      pagination: { page: number; total: number; totalPages: number }
      degraded: boolean
    }
  }

  return {
    async albums(input: MusicSearchInput, options?: MetadataReadOptions) {
      const query = new URLSearchParams({ page: String(input.page), pageSize: String(input.pageSize) })
      const filters = {
        q: [input.q, input.title].filter(Boolean).join(' ') || (input.genre || input.year ? undefined : input.artist),
        artistName: input.artist,
        genre: input.genre,
        year: input.year,
        type: input.releaseType,
      }
      for (const [name, value] of Object.entries(filters)) if (value) query.set(name, value)
      const { items, pagination, degraded } = await read<Album>('albums', query, options)
      const results = items.map(
        (item): MusicAlbumSearchItem => ({
          mediaKey: albumKey(item.releaseGroup),
          provider: 'musicbrainz',
          resourceType: 'release-group',
          mbid: item.releaseGroup,
          releaseGroupMbid: item.releaseGroup,
          title: item.title,
          artist: item.artist || null,
          artists: item.artists.map(({ mbid, name }) => ({ id: mbid, name, joinPhrase: '' })),
          firstReleaseDate: item.firstReleaseDate,
          releaseDate: item.firstReleaseDate,
          releaseYear: item.firstReleaseDate?.slice(0, 4) ?? null,
          primaryType: item.primaryType,
          secondaryTypes: item.secondaryTypes,
          country: null,
          disambiguation: null,
          coverArt: {
            frontUrl: item.imageUrl ?? item.fallbackImageUrl,
            frontThumbnailUrl: item.thumbnailUrl ?? item.imageUrl ?? item.fallbackImageUrl,
            backUrl: null,
            backThumbnailUrl: null,
          },
        }),
      )
      return {
        results,
        page: pagination.page,
        totalResults: pagination.total,
        totalPages: pagination.totalPages,
        degraded,
      }
    },
    async artists(q: string, options?: MetadataReadOptions) {
      const { items, degraded } = await read<Artist>('artists', new URLSearchParams({ q, pageSize: '20' }), options)
      const results: MusicArtistSearchItem[] = items.map(({ mbid, imageUrl, thumbnailUrl, ...artist }) => ({
        ...artist,
        mediaKey: `musicbrainz:artist:${mbid}`,
        photoUrl: thumbnailUrl ?? imageUrl,
      }))
      return { items: results, degraded }
    },
    async songs(q: string, options?: MetadataReadOptions) {
      const { items, degraded } = await read<Song>('recordings', new URLSearchParams({ q, pageSize: '20' }), options)
      const results: MusicSongSearchItem[] = items.map((item) => ({
        mediaKey: `musicbrainz:recording:${item.recording}`,
        title: item.title,
        artists: item.artists.map(({ name }) => name),
        durationMs: item.length,
        disambiguation: item.disambiguation,
        album: item.album
          ? { mediaKey: albumKey(item.album.releaseGroup), title: item.album.title, releaseYear: item.album.year }
          : null,
        coverUrl: item.thumbnailUrl ?? item.imageUrl ?? item.fallbackImageUrl,
      }))
      return { items: results, degraded }
    },
  }
}

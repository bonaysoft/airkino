import { parseMediaKey } from '@shared/media-key'
import type {
  CatalogAlbum,
  CatalogAlbumEdition,
  MusicAlbumDetails,
  MusicAlbumSearchItem,
  MusicArtistSearchItem,
  MusicChartItem,
  MusicIdSource,
  MusicIdType,
  MusicRecordingDetails,
  MusicReleaseSummary,
  MusicReleaseType,
  MusicSongSearchItem,
  MusicSourceItem,
} from '@shared/types'
import { readChartEntries } from './charts'
import { apiRequest, apiResourcePage, query } from './client'

export async function searchMusicAlbums(input: {
  query?: string
  artist?: string
  title?: string
  releaseType?: MusicReleaseType
  page: number
  pageSize?: number
}) {
  return apiResourcePage<MusicAlbumSearchItem>(
    `/api/catalog/albums${query({
      q: input.query,
      artist: input.artist,
      title: input.title,
      releaseType: input.releaseType,
      page: input.page,
      pageSize: input.pageSize,
    })}`,
    'Failed to search music albums.',
  )
}

/** The Deezer music charts: top albums, songs and artists by genre (0 is every genre), and new releases. */
export type MusicChartId =
  | 'albums-top'
  | 'songs-top'
  | 'artists-top'
  | 'albums-new'
  | 'albums-country'
  | 'songs-country'
  | 'songs-spotify'

export async function readMusicChart(
  chartId: MusicChartId,
  input: { genre?: number; country?: string; page: number; pageSize: number },
) {
  return readChartEntries<MusicChartItem>(chartId, input)
}

export async function getMusicAlbumDetails(mediaKey: string): Promise<MusicAlbumDetails> {
  const isEdition = parseMediaKey(mediaKey)?.resourceType === 'release'
  const resource = await apiRequest<CatalogAlbum | CatalogAlbumEdition>(
    `/api/catalog/${isEdition ? 'album-editions' : 'albums'}/${encodeURIComponent(mediaKey)}`,
    'Failed to load music album details.',
  )
  return albumDetails(resource, 'preferredEdition' in resource ? resource.preferredEdition : resource)
}

/**
 * An album without its tracks, from one MusicBrainz read: its preferred edition is linked as
 * `links.preferredEdition` and read with `getMusicAlbumEdition`.
 */
export async function getMusicAlbum(mediaKey: string): Promise<CatalogAlbum> {
  return apiRequest<CatalogAlbum>(
    `/api/catalog/albums/${encodeURIComponent(mediaKey)}?edition=link`,
    'Failed to load music album details.',
  )
}

/** An album edition with its discs and tracks. */
export async function getMusicAlbumEdition(mediaKey: string): Promise<CatalogAlbumEdition> {
  return apiRequest<CatalogAlbumEdition>(
    `/api/catalog/album-editions/${encodeURIComponent(mediaKey)}`,
    'Failed to load music album details.',
  )
}

/** The edition key an album links as its preferred edition, if it has one. */
export function preferredEditionKey(album: CatalogAlbum): string | null {
  if (album.preferredEdition) return album.preferredEdition.mediaKey
  const link = album.links.preferredEdition
  if (!link) return null
  const key = decodeURIComponent(link.slice(link.lastIndexOf('/') + 1))
  return parseMediaKey(key)?.resourceType === 'release' ? key : null
}

/**
 * An album as the pages use it, from the album (or edition) read and, once read, its preferred
 * edition, which brings the tracks, aliases and the edition's own cover.
 */
export function albumDetails(
  resource: CatalogAlbum | CatalogAlbumEdition,
  edition: CatalogAlbumEdition | null,
): MusicAlbumDetails {
  const preferredRelease: MusicReleaseSummary | null = edition
    ? {
        mediaKey: edition.mediaKey,
        mbid: edition.mbid,
        title: edition.title,
        date: edition.releaseDate,
        country: edition.country,
        status: edition.status,
        barcode: edition.barcode,
        formats: edition.formats,
      }
    : null
  return {
    ...resource,
    detailMediaKey: resource.mediaKey,
    releaseMbid: edition?.mbid ?? null,
    preferredRelease,
    releases: preferredRelease ? [preferredRelease] : [],
    releaseDate: edition?.releaseDate ?? resource.firstReleaseDate,
    country: edition?.country ?? null,
    barcode: edition?.barcode ?? null,
    formats: edition?.formats ?? [],
    aliases: edition?.aliases ?? resource.aliases,
    coverArt: edition?.coverArt ?? resource.coverArt,
    media: edition?.discs ?? [],
  }
}

/** Artists MusicBrainz knows by name, to follow. */
export async function searchMusicArtists(q: string) {
  return (
    await apiRequest<{ items: MusicArtistSearchItem[] }>(
      `/api/catalog/artists${query({ q })}`,
      'Failed to search music artists.',
    )
  ).items
}

/** Songs (recordings) MusicBrainz knows by title, to get. */
export async function searchMusicSongs(q: string) {
  return (
    await apiRequest<{ items: MusicSongSearchItem[] }>(
      `/api/catalog/songs${query({ q })}`,
      'Failed to search music songs.',
    )
  ).items
}

/** A MusicBrainz recording: its artists, length, and the album it is filed under. */
export async function getMusicRecording(mediaKey: string): Promise<MusicRecordingDetails> {
  return apiRequest<MusicRecordingDetails>(
    `/api/catalog/recordings/${encodeURIComponent(mediaKey)}`,
    'Failed to load the song.',
  )
}

/** A Deezer, Spotify or Apple Music item by its id there, with the MusicBrainz ids AirMeta matched it to. */
export async function getMusicSourceItem(
  source: MusicIdSource,
  type: MusicIdType,
  id: string,
): Promise<MusicSourceItem> {
  return apiRequest<MusicSourceItem>(
    `/api/catalog/music-source-items/${source}/${type}/${encodeURIComponent(id)}`,
    'Failed to check the item.',
  )
}

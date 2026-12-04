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
  const edition = 'preferredEdition' in resource ? resource.preferredEdition : resource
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
    aliases: resource.aliases,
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

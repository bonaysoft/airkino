// Music fetched: an album's download is laid out as `Music/Artist/Album (Year)/…`, and a
// connector song's under the MusicBrainz album it was matched to.

import { isAlbumKey, type MusicLibraryKind } from '@server/modules/library'
import { resolveMusicTargets } from '@server/modules/metadata'
import type { DownloadRecord } from '../../ports'
import type { AcquisitionKind, AcquisitionKindDeps } from './kind'

type Deps = AcquisitionKindDeps

export function createMusicAcquisitionKind(library: MusicLibraryKind): AcquisitionKind {
  /** The folder an album's files are archived under: `Music/Artist/Album (Year)`. */
  const albumArchiveFolder = async (deps: Deps, mediaKey: string): Promise<string | null> => {
    try {
      const album = await library.album(deps, mediaKey)
      // The catalog keeps the album it read, so the download's files are filed without reading it again.
      if (!album.known && album.tracks.length > 0) {
        await library.describeAlbum(deps, album).catch(() => undefined)
      }
      const name = album.releaseYear ? `${album.title} (${album.releaseYear})` : album.title
      return ['Music', album.artist ?? 'Unknown Artist', name].join('/')
    } catch {
      return null
    }
  }

  return {
    id: 'music',

    async archiveSubject(deps, download) {
      const fallback = download.spec.title || download.id
      if (isAlbumKey(download.resourceKey)) {
        // An album request: `Music/Artist/Album (Year)/…`, keeping the release's own disc folders.
        const folder = await albumArchiveFolder(deps, download.resourceKey)
        return { kind: 'files', folder: folder ?? `Music/${fallback}`, accept: ['audio'] }
      }
      const songAlbumKey = await musicTrackAlbumKey(deps, download)
      if (!songAlbumKey) return null
      // A song from a music connector: filed under the MusicBrainz album it was matched to.
      const folder = await albumArchiveFolder(deps, songAlbumKey)
      return folder ? { kind: 'files', folder, accept: ['audio'] } : null
    },

    async searchPlan(deps, work) {
      const album = await deps.musicProvider.details(await resolveMusicTargets(deps), work.mediaKey)
      const query = [album.artist, album.title].filter(Boolean).join(' ')
      return {
        display: { title: album.title, year: album.releaseYear, imageUrl: album.coverArt.frontThumbnailUrl ?? null },
        mediaKind: 'music',
        target: { kind: 'music' },
        inputs: [
          { query, searchType: 'audiosearch', categories: [3000, 3040] },
          { query, searchType: 'audiosearch' },
        ],
        unreleased: false,
      }
    },
  }
}

/** The MusicBrainz album a connector song's download is filed under, when the song is matched. */
async function musicTrackAlbumKey(
  deps: Deps,
  download: Pick<DownloadRecord, 'resourceKind' | 'resourceKey'>,
): Promise<string | null> {
  if (download.resourceKind !== 'music_track') return null
  const track = await deps.songsRepo.findByMediaKey(download.resourceKey)
  return track?.musicbrainz.status === 'matched' ? track.musicbrainz.albumKey : null
}

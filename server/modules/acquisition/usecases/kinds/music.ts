import { isAlbumKey, type MusicLibraryKind } from '@server/modules/library'
import { resolveMusicTargets } from '@server/modules/metadata'
import type { DownloadRecord } from '../../ports'
import type { AcquisitionKind, AcquisitionKindDeps } from './kind'

type Deps = AcquisitionKindDeps

export function createMusicAcquisitionKind(library: MusicLibraryKind): AcquisitionKind {
  const albumArchiveFolder = async (deps: Deps, mediaKey: string): Promise<string | null> => {
    try {
      const album = await library.album(deps, mediaKey)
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
        const folder = await albumArchiveFolder(deps, download.resourceKey)
        return { kind: 'files', folder: folder ?? `Music/${fallback}`, accept: ['audio'] }
      }
      const songAlbumKey = await musicTrackAlbumKey(deps, download)
      if (!songAlbumKey) return null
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

async function musicTrackAlbumKey(
  deps: Deps,
  download: Pick<DownloadRecord, 'resourceKind' | 'resourceKey'>,
): Promise<string | null> {
  if (download.resourceKind !== 'music_track') return null
  const track = await deps.songsRepo.findByMediaKey(download.resourceKey)
  return track?.musicbrainz.status === 'matched' ? track.musicbrainz.albumKey : null
}

import { isAlbumKey, type MusicLibraryKind } from '@server/modules/library'
import { creditNames, readMusicAlbum } from '@server/modules/metadata'
import { resolveStorageDirectories } from '@shared/download-metadata'
import type { ReleaseSubject } from '@shared/fulfilment-rules'
import { uniqueStrings } from '@shared/indexer-search'
import type { StorageDirectories } from '@shared/types/storage'
import type { DownloadRecord } from '../../ports'
import type { AcquisitionKind, AcquisitionKindDeps } from './kind'

type Deps = AcquisitionKindDeps

export function createMusicAcquisitionKind(library: MusicLibraryKind): AcquisitionKind {
  const albumArchiveFolder = async (deps: Deps, mediaKey: string, musicDir: string): Promise<string | null> => {
    try {
      const album = await library.album(deps, mediaKey)
      if (!album.known && album.tracks.length > 0) {
        await library.describeAlbum(deps, album).catch(() => undefined)
      }
      const name = album.releaseYear ? `${album.title} (${album.releaseYear})` : album.title
      return [musicDir, album.artist ?? 'Unknown Artist', name].join('/')
    } catch {
      return null
    }
  }

  return {
    id: 'music',

    async archiveSubject(deps, download, directories?: StorageDirectories | null) {
      const musicDir = resolveStorageDirectories(directories).music
      const fallback = download.spec.title || download.id
      if (isAlbumKey(download.resourceKey)) {
        const folder = await albumArchiveFolder(deps, download.resourceKey, musicDir)
        return { kind: 'files', folder: folder ?? `${musicDir}/${fallback}`, accept: ['audio'] }
      }
      const songAlbumKey = await musicTrackAlbumKey(deps, download)
      if (!songAlbumKey) return null
      const folder = await albumArchiveFolder(deps, songAlbumKey, musicDir)
      return folder ? { kind: 'files', folder, accept: ['audio'] } : null
    },

    async searchPlan(deps, work) {
      const album = await readMusicAlbum(deps, work.mediaKey)
      const query = [album.artist, album.title].filter(Boolean).join(' ')
      const subject: ReleaseSubject = {
        titles: uniqueStrings([
          album.title,
          ...(album.names ?? []).map(({ value }) => value),
          ...album.aliases.map((alias) => alias.name),
        ]),
        creators: uniqueStrings([album.artist, ...creditNames(album.artists)]),
        year: album.releaseYear,
        imdbId: null,
        tmdbId: null,
      }
      return {
        display: { title: album.title, year: album.releaseYear, imageUrl: album.coverArt.frontThumbnailUrl ?? null },
        mediaKind: 'music',
        target: { kind: 'music', subject },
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

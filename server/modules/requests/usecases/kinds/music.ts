import { ResourceUpstreamError } from '@server/kernel/errors'
import { type AcquisitionKind, IndexerNotConfiguredError } from '@server/modules/acquisition'
import type { MusicLibraryKind } from '@server/modules/library'
import { musicRequestTarget } from '@shared/media-key'
import { RequestItemInvalidError } from '../../errors'
import { fillingSongBySong, fulfilAlbumFromSources, fulfilSongRequest } from '../music-fulfilment'
import { ACTIVE_DOWNLOAD } from './fetch'
import type { RequestKind } from './kind'

export function createMusicRequestKind(library: MusicLibraryKind, acquisition: AcquisitionKind): RequestKind {
  return {
    id: 'music',
    requestKinds: ['music'],
    preview: { requestKind: 'music', mediaKey: null },

    requestedItem({ mediaKey, seasonNumber, bookFormat }) {
      const target = musicRequestTarget(mediaKey)
      if (!target) return null
      if (target === 'artist') throw new RequestItemInvalidError('An artist is followed, not requested.')
      if (seasonNumber !== undefined) throw new RequestItemInvalidError('Only a series takes a season.')
      if (bookFormat) throw new RequestItemInvalidError('Only a book takes a format.')
      return library.itemKey(mediaKey)
    },

    async describeRequested(deps, { mediaKey, albumKey: matched }) {
      if (musicRequestTarget(mediaKey) === 'song') {
        if (matched) {
          const itemId = await library.describeTrackOn(deps, matched, mediaKey)
          if (itemId) return itemId
        }
        const song = await library.recording(deps, mediaKey)
        if (!song.album) throw new RequestItemInvalidError('MusicBrainz lists this song on no album.')
        return library.itemOf(deps, mediaKey, { read: { song } })
      }
      const album = await library.album(deps, mediaKey)
      if (album.tracks.length === 0) throw new ResourceUpstreamError('Complete album details are unavailable.')
      return library.describeAlbum(deps, album)
    },

    alsoCompletedBy() {
      return []
    },

    async requestPlans(deps, request) {
      return musicRequestTarget(request.mediaKey) === 'song'
        ? []
        : [await acquisition.searchPlan(deps, request, { bookFormat: 'ebook' })]
    },

    async fulfil(run) {
      if (musicRequestTarget(run.request.mediaKey) === 'song') return fulfilSongRequest(run)
      const downloads = await run.downloads()
      const [newest] = downloads
      if (newest?.resourceKind === 'release' && ACTIVE_DOWNLOAD.has(newest.status)) {
        await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: run.now, nextSearchAt: null })
        return { kind: 'skipped' }
      }
      if (fillingSongBySong(downloads)) return fulfilAlbumFromSources(run)
      let found: Awaited<ReturnType<typeof run.find>>
      try {
        found = await run.find(await this.requestPlans(run.deps, run.request))
      } catch (error) {
        if (error instanceof IndexerNotConfiguredError) return fulfilAlbumFromSources(run)
        throw error
      }
      if (!found.outcome.choice && found.outcome.answered) {
        const fromSources = await fulfilAlbumFromSources(run)
        if (fromSources.kind !== 'waiting') return fromSources
      }
      return run.take(found)
    },

    async followUp(run) {
      await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: run.now, nextSearchAt: null })
      return { kind: 'skipped' }
    },

    async followUpAt() {
      return null
    },

    downloadCategory() {
      return null
    },
  }
}

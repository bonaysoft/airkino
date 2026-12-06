// Music asked for: an album, fetched as one release from the indexers or song by song from the
// music sources (ADR 0016), or a single song from the music sources.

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
        // A song matched to its album already (a playlist's) is placed from the album alone.
        if (matched) {
          const itemId = await library.describeTrackOn(deps, matched, mediaKey)
          if (itemId) return itemId
        }
        const song = await library.recording(deps, mediaKey)
        if (!song.album) throw new RequestItemInvalidError('MusicBrainz lists this song on no album.')
        return library.itemOf(deps, mediaKey, { read: { song } })
      }
      // The album with each of its tracks, so it is held once every track is.
      const album = await library.album(deps, mediaKey)
      if (album.tracks.length === 0) throw new ResourceUpstreamError('Complete album details are unavailable.')
      return library.describeAlbum(deps, album)
    },

    alsoCompletedBy() {
      return []
    },

    async requestPlans(deps, request) {
      // A song comes from the music sources alone.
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
      // An album coming song by song keeps doing so (ADR 0016).
      if (fillingSongBySong(downloads)) return fulfilAlbumFromSources(run)
      let found: Awaited<ReturnType<typeof run.find>>
      try {
        found = await run.find(await this.requestPlans(run.deps, run.request))
      } catch (error) {
        // An instance with no music indexer gets its albums from the music sources alone.
        if (error instanceof IndexerNotConfiguredError) return fulfilAlbumFromSources(run)
        throw error
      }
      // Only when the indexers answered and none has the album are its songs fetched from the
      // music sources: an indexer that is down may have it once it is back.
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

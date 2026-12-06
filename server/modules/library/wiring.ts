// Builds the library module over D1. Only `server/composition.ts` and the API tests import this
// file: it loads drizzle and airfin-core, which `index.ts` must not.
import type { createDb } from '@server/db/client'
import type { Library } from './index'
import { createBookAnnotationsRepo } from './repos/book-annotations'
import { createBookLibraryRepo } from './repos/books'
import { createLibraryCatalog } from './repos/catalog'
import { createCollectionsRepo } from './repos/collections'
import { createCollectionsRebuild } from './repos/collections-rebuild'
import { createFetchedSubtitlesRepo } from './repos/fetched-subtitles'
import { createMediaSegmentsGateway } from './repos/media-segments'
import { createMusicLibraryRepo } from './repos/music'
import { createPlayStateRepo } from './repos/play-state'
import { createPlaylistsRepo } from './repos/playlists'
import { scannedFiles } from './repos/scanned-files'
import { createSubtitlesRepo } from './repos/subtitles'
import { createUnidentifiedFilesRepo } from './repos/unidentified-files'
import { createLibraryVideoItems, createMediaFilesRepo } from './repos/video'

export { LIBRARIES } from './repos/catalog'

/** `fetchFn` reads TMDB for the collections rebuild, through the metadata transport. */
export function createLibrary(db: ReturnType<typeof createDb>, fetchFn?: typeof fetch): Library {
  return {
    libraryCatalog: createLibraryCatalog(db),
    libraryVideoItems: createLibraryVideoItems(db),
    scannedFiles,
    collectionsRebuild: createCollectionsRebuild(db, fetchFn),
    mediaFilesRepo: createMediaFilesRepo(db),
    musicLibraryRepo: createMusicLibraryRepo(db),
    bookLibraryRepo: createBookLibraryRepo(db),
    bookAnnotationsRepo: createBookAnnotationsRepo(db),
    playStateRepo: createPlayStateRepo(db),
    playlistsRepo: createPlaylistsRepo(db),
    collectionsRepo: createCollectionsRepo(db),
    mediaSegments: createMediaSegmentsGateway(db),
    subtitlesRepo: createSubtitlesRepo(db),
    fetchedSubtitlesRepo: createFetchedSubtitlesRepo(db),
    unidentifiedFilesRepo: createUnidentifiedFilesRepo(db),
  }
}

// Builds the library module over D1. Only `server/composition.ts` and the API tests import this
// file: it loads drizzle and airfin-core, which `index.ts` must not.
import type { createDb } from '@server/db/client'
import type { Library } from './index'
import { createBookLibraryRepo } from './repos/books'
import { createLibraryCatalog } from './repos/catalog'
import { createCatalogEntries } from './repos/catalog-entries'
import { createFetchedSubtitlesRepo } from './repos/fetched-subtitles'
import { createItemCardsRepo } from './repos/item-cards'
import { createMediaSegmentsGateway } from './repos/media-segments'
import { createMusicLibraryRepo } from './repos/music'
import { scannedFiles } from './repos/scanned-files'
import { createSongsRepo } from './repos/songs'
import { createSubtitlesRepo } from './repos/subtitles'
import { createUnidentifiedFilesRepo } from './repos/unidentified-files'
import { createLibraryVideoItems, createMediaFilesRepo } from './repos/video'

export { createJellyfinAuth, createJellyfinStorageRegistry } from './gateways/jellyfin'
export { LIBRARIES } from './repos/catalog'

export function createLibrary(db: ReturnType<typeof createDb>): Library {
  return {
    libraryCatalog: createLibraryCatalog(db),
    libraryVideoItems: createLibraryVideoItems(db),
    itemCards: createItemCardsRepo(db),
    scannedFiles,
    mediaFilesRepo: createMediaFilesRepo(db),
    musicLibraryRepo: createMusicLibraryRepo(db),
    bookLibraryRepo: createBookLibraryRepo(db),
    songsRepo: createSongsRepo(db),
    catalogEntries: createCatalogEntries(db),
    mediaSegments: createMediaSegmentsGateway(db),
    subtitlesRepo: createSubtitlesRepo(db),
    fetchedSubtitlesRepo: createFetchedSubtitlesRepo(db),
    unidentifiedFilesRepo: createUnidentifiedFilesRepo(db),
  }
}
export { openAiCompatibleTranslator } from './gateways/subtitle-translator'
export { createSubtitleProviders } from './providers/subtitle-sources'

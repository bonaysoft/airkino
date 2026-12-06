// Builds the shelf module over D1. Only `server/composition.ts` and the API tests import this file:
// it loads drizzle and airfin-core, which `index.ts` must not.
import type { createDb } from '@server/db/client'
import type { Library } from '@server/modules/library'
import type { Shelf } from './index'
import { createAlbumCoversRepo } from './repos/album-covers'
import { createBookAnnotationsRepo } from './repos/book-annotations'
import { createCollectionsRepo } from './repos/collections'
import { createCollectionsRebuild } from './repos/collections-rebuild'
import { createListedSongsRepo } from './repos/listed-songs'
import { createMemberRowsRepo } from './repos/member-rows'
import { createMemberStateRepo } from './repos/member-state'
import { createPlayStateRepo } from './repos/play-state'
import { createPlaylistsRepo } from './repos/playlists'
import { createSongListsRepo } from './repos/song-lists'

/**
 * The shelf over the library's catalog: its songs and catalog entries are read through the
 * library. `fetchFn` reads TMDB for the collections rebuild, through the metadata transport.
 */
export function createShelf(
  db: ReturnType<typeof createDb>,
  library: Pick<Library, 'songsRepo' | 'catalogEntries'>,
  fetchFn?: typeof fetch,
): Shelf {
  return {
    memberStateRepo: createMemberStateRepo(db),
    playStateRepo: createPlayStateRepo(db),
    bookAnnotationsRepo: createBookAnnotationsRepo(db),
    songListsRepo: createSongListsRepo(db, library.songsRepo),
    listedSongsRepo: createListedSongsRepo(db, library.songsRepo),
    playlistsRepo: createPlaylistsRepo(db, library.catalogEntries),
    collectionsRepo: createCollectionsRepo(db, library.catalogEntries),
    collectionsRebuild: createCollectionsRebuild(db, fetchFn),
    albumCoversRepo: createAlbumCoversRepo(db),
    memberRowsRepo: createMemberRowsRepo(db),
  }
}

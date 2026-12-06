// The shelf module (ADR 0025): a member's state on the library's items. Saved and watched, the
// place in a film, an episode or a book, liked songs and song lists, playlists, the collections
// Jellyfin clients share, and the passages marked in ebooks. It uses the library, which does not
// use it; it deletes a removed member's rows on `member.removed`.

export { likedSongsListId } from './domain/liked-songs'
export {
  bookPlaceRoutes,
  collectionRoutes,
  favoriteSongRoutes,
  markRoutes,
  playlistRoutes,
  playStateRoutes,
} from './http/routes'
export type * from './ports'
export { backfillMusicArtwork } from './usecases/album-covers'
export { getLibraryBook, listLibraryBooks, saveBookProgress } from './usecases/book-places'
export { reconcileCollections } from './usecases/collections'
export type { ShelfDeps } from './usecases/deps'
export { saveLibraryState, setWatchedState } from './usecases/member-state'
export { forgetMember } from './usecases/members'
export { type MusicLibraryPageState, readMusicLibraryState } from './usecases/music-page-state'
export {
  deleteSongList,
  LIKED_SONGS,
  type ListSource,
  listSongLists,
  readSongList,
  removeFavoriteSong,
  type ServiceSong,
  type SongFetchState,
  setFavoriteSong,
  songInput,
  songItem,
  songListSummary,
  songListTrack,
} from './usecases/song-lists'

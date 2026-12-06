// The media kinds whole (ADR 0024, decision 9): each kind's library, acquisition and requests
// faces, assembled by `composition.ts`, and the questions answered by asking each in turn.

import {
  type AcquisitionKind,
  createBookAcquisitionKind,
  createMusicAcquisitionKind,
  createVideoAcquisitionKind,
  type TitleCardRead,
  type VideoAcquisitionKind,
} from '@server/modules/acquisition'
import {
  type BookLibraryKind,
  type CatalogKey,
  createBookLibraryKind,
  createMusicLibraryKind,
  type LibraryKind,
  type LibraryKindReads,
  type MusicLibraryKind,
  titleCard,
  videoLibraryKind,
} from '@server/modules/library'
import { getBook, readMusicAlbum, readMusicRecording } from '@server/modules/metadata'
import type { RequestKind as RequestQuotaKind } from '@shared/types'
import { createBookRequestKind } from './book'
import type { RequestKind, RequestTarget } from './kind'
import { createMusicRequestKind } from './music'
import { createVideoRequestKind } from './video'

export { MISSING_FORMAT_SEARCH_MS } from './book'
export { ACTIVE_DOWNLOAD } from './fetch'
export type {
  Found,
  FulfilmentOutcome,
  FulfilmentRun,
  RequestKind,
  RequestKindDeps,
  RequestTarget,
  RequestView,
  WantedSong,
} from './kind'
export { VIDEO_PREVIEW_SAMPLE } from './video'

/** One media kind's three faces; a later face stands on the earlier ones. */
export interface MediaKind<L extends LibraryKind = LibraryKind, A extends AcquisitionKind = AcquisitionKind> {
  library: L
  acquisition: A
  request: RequestKind
}

/** Every media kind, by its id, and each module's faces of them in the order they are asked. */
export interface MediaKinds {
  video: MediaKind<LibraryKind, VideoAcquisitionKind>
  music: MediaKind<MusicLibraryKind>
  book: MediaKind<BookLibraryKind>
  library: readonly LibraryKind[]
  acquisition: readonly AcquisitionKind[]
  request: readonly RequestKind[]
}

/** The reads the library and acquisition faces are given: a book's, an album's and a song's details, and a title's card. */
const reads: LibraryKindReads & { titleCard: TitleCardRead } = {
  book: (deps, mediaKey) => getBook(deps, mediaKey),
  musicAlbum: readMusicAlbum,
  musicRecording: readMusicRecording,
  titleCard,
}

/** Builds each kind's library face, then its acquisition face over it, then its requests face over both. */
export function assembleMediaKinds(): MediaKinds {
  const videoAcquisition = createVideoAcquisitionKind(videoLibraryKind, reads.titleCard)
  const video = {
    library: videoLibraryKind,
    acquisition: videoAcquisition,
    request: createVideoRequestKind(videoLibraryKind, videoAcquisition),
  }
  const musicLibrary = createMusicLibraryKind(reads)
  const musicAcquisition = createMusicAcquisitionKind(musicLibrary)
  const music = {
    library: musicLibrary,
    acquisition: musicAcquisition,
    request: createMusicRequestKind(musicLibrary, musicAcquisition),
  }
  const bookLibrary = createBookLibraryKind(reads)
  const bookAcquisition = createBookAcquisitionKind(bookLibrary)
  const book = {
    library: bookLibrary,
    acquisition: bookAcquisition,
    request: createBookRequestKind(bookLibrary, bookAcquisition),
  }
  const all = [video, music, book]
  return {
    video,
    music,
    book,
    library: all.map((kind) => kind.library),
    acquisition: all.map((kind) => kind.acquisition),
    request: all.map((kind) => kind.request),
  }
}

/** The kind whose works a request asks for, by the quota it counts against. */
export function kindOfRequest(kinds: readonly RequestKind[], request: { kind: RequestQuotaKind }): RequestKind {
  const kind = kinds.find((candidate) => candidate.requestKinds.includes(request.kind))
  if (!kind) throw new Error(`No media kind is requested as ${request.kind}.`)
  return kind
}

/** The kind a requested work is, with the item the request names; null for a work no kind requests. */
export function requestedItem(
  kinds: readonly RequestKind[],
  target: RequestTarget,
): { kind: RequestKind; key: CatalogKey } | null {
  for (const kind of kinds) {
    const key = kind.requestedItem(target)
    if (key) return { kind, key }
  }
  return null
}

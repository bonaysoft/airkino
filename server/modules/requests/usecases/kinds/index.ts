// The media kinds whole: each kind's requests face, the shape `composition.ts` assembles the three
// faces into (ADR 0025, decision 10), and the questions answered by asking each kind in turn.

import type { AcquisitionKind, VideoAcquisitionKind } from '@server/modules/acquisition'
import type { BookLibraryKind, CatalogKey, LibraryKind, MusicLibraryKind } from '@server/modules/library'
import type { RequestKind as RequestQuotaKind } from '@shared/types/common'
import type { RequestKind, RequestTarget } from './kind'

export { createBookRequestKind, MISSING_FORMAT_SEARCH_MS } from './book'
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
export { createMusicRequestKind } from './music'
export { createVideoRequestKind, VIDEO_PREVIEW_SAMPLE } from './video'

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

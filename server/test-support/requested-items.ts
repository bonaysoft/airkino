// Requested items recorded in a memory catalog without reading their details: for tests of the
// request flow, where the card a kind would read is beside the point. Deps given
// `mediaKinds: plainlyRequested()` describe each requested item under its media key as its title.
import type { MemoryLibraryCatalog } from '@server/modules/library'
import type { MediaKinds, RequestKind } from '@server/modules/requests'
import { testMediaKinds } from './media-kinds'

/** The media kinds, with each requested item put in the catalog under its media key as its title. */
export function plainlyRequested(kinds: MediaKinds = testMediaKinds): MediaKinds {
  const plain = (kind: RequestKind): RequestKind => ({
    ...kind,
    async describeRequested(deps, target) {
      const key = kind.requestedItem(target)
      if (!key) throw new Error(`${kind.id} does not request ${target.mediaKey}`)
      return (deps.libraryCatalog as MemoryLibraryCatalog).put(key, { title: target.mediaKey })
    },
  })
  const video = { ...kinds.video, request: plain(kinds.video.request) }
  const music = { ...kinds.music, request: plain(kinds.music.request) }
  const book = { ...kinds.book, request: plain(kinds.book.request) }
  return { ...kinds, video, music, book, request: [video.request, music.request, book.request] }
}

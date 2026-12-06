// The reads the media kinds' faces make through use cases that are not in a module yet: a book's,
// an album's and a song's details, and a title's card. `composition.ts` assembles the kinds with
// them; tests assemble the same kinds.

import { titleCard } from '@server/modules/library'
import { readMusicAlbum, readMusicRecording } from '@server/modules/metadata'
import type { MediaKindReads } from '@server/modules/requests'
import { getBook } from './books'

export const mediaKindReads: MediaKindReads = {
  book: (deps, mediaKey) => getBook(deps, mediaKey),
  musicAlbum: readMusicAlbum,
  musicRecording: readMusicRecording,
  titleCard,
}

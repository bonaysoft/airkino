// What a request is, read from the type of the item it asks for.
import type { CatalogItemType } from '@server/modules/library'
import { audiobookFormat, ebookFormat, musicFormat, videoTier } from '@shared/fulfilment-rules'
import type { RequestKind } from '@shared/types/common'
import type { BookFormat } from '@shared/types/library'

/** The kinds of item a request may ask for, and the weekly quota each counts against. */
const QUOTA_KINDS: Partial<Record<CatalogItemType, RequestKind>> = {
  Movie: 'movie',
  Season: 'tv',
  MusicAlbum: 'music',
  // A song is a music request as well as an album (ADR 0016).
  Audio: 'music',
  Book: 'book',
  AudioBook: 'book',
}

/** The quota a request for an item of this type counts against; null for a type nobody requests. */
export function requestKindOf(type: CatalogItemType): RequestKind | null {
  return QUOTA_KINDS[type] ?? null
}

/** An audiobook asked for on its own; a book's ebook item stands for the book asked for whole. */
export function bookFormatOf(type: CatalogItemType): BookFormat | null {
  return type === 'AudioBook' ? 'audiobook' : null
}

/** A release's grade, read from its name: a video's tier, or a music or book format. */
export function releaseGrade(kind: RequestKind, title: string): string | null {
  if (kind === 'movie' || kind === 'tv') return videoTier({ title })
  if (kind === 'music') return musicFormat(title)
  return audiobookFormat(title) ?? ebookFormat(title)
}

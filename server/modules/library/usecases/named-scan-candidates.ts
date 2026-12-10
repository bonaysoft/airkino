import type { StorageScanFileCandidate, StorageScanFileGuess } from '@shared/types/library'
import type { BookSearchItem, MusicAlbumName, MusicAlbumSearchItem } from '@shared/types/metadata'
import { type CandidateName, rankAlbumCandidates, rankBookCandidates } from '@tftt/airfin-core'
import { MAX_SCAN_CANDIDATES, normalizeTitle, titleReason } from '../domain/scan-match'

export function rankScanAlbums(
  guess: StorageScanFileGuess,
  results: readonly MusicAlbumSearchItem[],
): StorageScanFileCandidate[] {
  const albums = new Map(results.map((album) => [album.releaseGroupMbid, album]))
  const sources = results.map((album) => ({
    id: album.releaseGroupMbid,
    title: album.title,
    names: albumNames(album.title, album.names ?? []),
    releaseYear: album.releaseYear ? Number(album.releaseYear) : null,
    artist: album.artist,
    artists: album.artists.map(({ name }) => name),
  }))
  return rankAlbumCandidates(guess, sources)
    .slice(0, MAX_SCAN_CANDIDATES)
    .map(({ candidate, matchedName, yearMatched }, index) => ({
      kind: 'album',
      album: albums.get(candidate.id)!,
      reason: titleReason(Boolean(matchedName), false, yearMatched),
      best: index === 0 && Boolean(matchedName),
    }))
}

export function rankScanBooks(
  guess: StorageScanFileGuess,
  results: readonly BookSearchItem[],
): StorageScanFileCandidate[] {
  const books = new Map(results.map((book) => [book.mediaKey, book]))
  const sources = results.map((book) => {
    const [originalTitle] = book.aliases
    return {
      id: book.mediaKey,
      title: originalTitle ?? book.title,
      localizedTitle: originalTitle ? book.title : null,
      firstPublishYear: book.firstPublishYear,
      authors: book.authors,
    }
  })
  const author = guess.creator ? normalizeTitle(guess.creator) : ''
  return rankBookCandidates(guess, sources)
    .slice(0, MAX_SCAN_CANDIDATES)
    .map(({ candidate, matchedName, yearMatched }, index) => {
      const book = books.get(candidate.id)!
      const authorMatched = Boolean(
        author &&
          book.authors.some((credit) => {
            const name = normalizeTitle(credit)
            return name && (name.includes(author) || author.includes(name))
          }),
      )
      return {
        kind: 'book',
        book,
        reason: titleReason(Boolean(matchedName), authorMatched, yearMatched),
        best: index === 0 && Boolean(matchedName) && (!author || authorMatched),
      }
    })
}

function albumNames(title: string, writings: readonly MusicAlbumName[]): CandidateName[] {
  const names = new Map<string, CandidateName>()
  const primaryTitle = title.trim()
  for (const { value, primary, locale } of writings) {
    const text = value.trim()
    if (!text || text === primaryTitle) continue
    const previous = names.get(text)
    if (!previous || (primary && !previous.primary)) {
      names.set(text, { value: text, locale: locale ?? undefined, primary: primary ?? undefined })
    }
  }
  return [...names.values()]
}

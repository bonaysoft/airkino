import type { StorageScanFileCandidate, StorageScanFileGuess } from '@shared/types/library'
import type { BookSearchItem, MusicAlbumName, MusicAlbumSearchItem } from '@shared/types/metadata'
import { type CandidateName, type RankedCandidate, rankAlbumCandidates, rankBookCandidates } from '@tftt/airfin-core'
import { MAX_SCAN_CANDIDATES, titleReason } from '../domain/scan-match'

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
    .map((ranked, index) => {
      const { reason, best } = scanRank(guess, ranked, index)
      return {
        kind: 'album',
        album: albums.get(ranked.candidate.id)!,
        reason,
        best: best && Boolean(guess.creator || ranked.yearMatched),
      }
    })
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
  return rankBookCandidates(guess, sources)
    .slice(0, MAX_SCAN_CANDIDATES)
    .map((ranked, index) => ({
      kind: 'book',
      book: books.get(ranked.candidate.id)!,
      ...scanRank(guess, ranked, index),
    }))
}

function scanRank(
  guess: StorageScanFileGuess,
  { matchedName, creditMatched, yearMatched }: RankedCandidate,
  index: number,
): Pick<StorageScanFileCandidate, 'reason' | 'best'> {
  const creditAccepted = !guess.creator || creditMatched
  return {
    reason: creditAccepted ? titleReason(Boolean(matchedName), creditMatched, yearMatched) : 'search',
    best: index === 0 && Boolean(matchedName) && creditAccepted,
  }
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

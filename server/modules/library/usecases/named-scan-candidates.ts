import { creditNames } from '@server/modules/metadata'
import type { StorageScanFileCandidate, StorageScanFileGuess } from '@shared/types/library'
import type { BookSearchItem, CatalogName, MusicAlbumSearchItem } from '@shared/types/metadata'
import { type CandidateName, type RankedCandidate, rankAlbumCandidates, rankBookCandidates } from '@tftt/airfin-core'
import { MAX_SCAN_CANDIDATES, titleReason } from '../domain/scan-match'
import type { ScanGuess } from '../ports'

export function unambiguousMatch(guess: ScanGuess, found: readonly StorageScanFileCandidate[]) {
  const best = found.find((candidate) => candidate.best)
  if (!best || best.kind === 'video') return null
  const year = guess.yearMayBeTitle ? null : guess.year
  const matchesYear = (candidate: StorageScanFileCandidate) =>
    year !== null &&
    (candidate.kind === 'album'
      ? Number(candidate.album.releaseYear) === year
      : candidate.kind === 'book' && candidate.book.firstPublishYear === year)
  const tied = found.some(
    (candidate) =>
      candidate !== best && candidate.reason === best.reason && matchesYear(candidate) === matchesYear(best),
  )
  return tied ? null : best
}

export function rankScanAlbums(
  guess: StorageScanFileGuess,
  results: readonly MusicAlbumSearchItem[],
): StorageScanFileCandidate[] {
  const albums = new Map(results.map((album) => [album.releaseGroupMbid, album]))
  const sources = Array.from(albums.values(), (album) => ({
    id: album.releaseGroupMbid,
    title: album.title,
    names: candidateNames(album.names),
    releaseYear: album.releaseYear ? Number(album.releaseYear) : null,
    artist: album.artist,
    artists: creditNames(album.artists),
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

export function rankScanBooks(guess: ScanGuess, results: readonly BookSearchItem[]): StorageScanFileCandidate[] {
  const books = new Map(results.map((book) => [book.mediaKey, book]))
  const sources = Array.from(books.values(), (book) => ({
    id: book.mediaKey,
    title: book.title,
    names: candidateNames(book.names, book.aliases),
    firstPublishYear: book.firstPublishYear,
    authors: [...new Set([...book.authors, ...creditNames(book.authorRefs ?? [])])],
  }))
  return rankBookCandidates(guess, sources)
    .slice(0, MAX_SCAN_CANDIDATES)
    .map((ranked, index) => ({
      kind: 'book',
      book: books.get(ranked.candidate.id)!,
      ...scanRank(guess, ranked, index),
    }))
}

function scanRank(
  guess: ScanGuess,
  { matchedName, creditMatched, yearMatched }: RankedCandidate,
  index: number,
): Pick<StorageScanFileCandidate, 'reason' | 'best'> {
  const confirmed = creditMatched || (!guess.creator && (!guess.yearMayBeTitle || yearMatched))
  return {
    reason: confirmed ? titleReason(Boolean(matchedName), creditMatched, yearMatched) : 'search',
    best: index === 0 && Boolean(matchedName) && confirmed,
  }
}

function candidateNames(writings: readonly CatalogName[] = [], aliases: readonly string[] = []): CandidateName[] {
  const names = writings.flatMap(({ value, locale, primary }) => {
    const text = value.trim()
    return text ? [{ value: text, locale: locale ?? undefined, primary: primary ?? undefined }] : []
  })
  return [
    ...names,
    ...aliases.filter((value) => !names.some((name) => name.value === value)).map((value) => ({ value })),
  ]
}

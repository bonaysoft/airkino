import { creditNames } from '@server/modules/metadata'
import type { StorageScanFileCandidate, StorageScanFileGuess } from '@shared/types/library'
import type { BookSearchItem, CatalogName, MusicAlbumSearchItem } from '@shared/types/metadata'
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

export function rankScanBooks(
  guess: StorageScanFileGuess,
  results: readonly BookSearchItem[],
): StorageScanFileCandidate[] {
  const books = new Map(results.map((book) => [book.mediaKey, book]))
  const sources = results.map((book) => ({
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

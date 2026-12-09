import { foldHanScript } from '@shared/han-script'
import type {
  StorageScanCandidateReason,
  StorageScanCollectionType,
  StorageScanFileCandidate,
  StorageScanFileGuess,
} from '@shared/types/library'
import type { BookSearchItem, MediaSearchItem, MusicAlbumSearchItem } from '@shared/types/metadata'

export const MAX_SCAN_CANDIDATES = 4

const REASON_SCORE: Record<StorageScanCandidateReason, number> = {
  isbn: 5,
  title_and_creator: 4,
  title_and_year: 3,
  title: 2,
  year: 1,
  search: 0,
}

export function rankScanCandidates(
  guess: StorageScanFileGuess,
  collectionType: StorageScanCollectionType,
  results: readonly MediaSearchItem[],
): StorageScanFileCandidate[] {
  const expectedKind = collectionType === 'tvshows' ? 'tv' : 'movie'
  const title = normalizeTitle(guess.title)
  const ranked = results
    .filter((item) => item.kind === 'movie' || item.kind === 'tv')
    .map((item, order) => {
      const reason = candidateReason(item, title, guess.year)
      const score = REASON_SCORE[reason] + (item.kind === expectedKind ? 0.5 : 0)
      return { item, reason, score, order }
    })
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, MAX_SCAN_CANDIDATES)
  return ranked.map(({ item, reason }, index) => ({
    kind: 'video' as const,
    media: item,
    reason,
    best: index === 0 && reason !== 'search',
  }))
}

function candidateReason(item: MediaSearchItem, title: string, year: number | null): StorageScanCandidateReason {
  const titleMatches =
    title.length > 0 && (normalizeTitle(item.title) === title || normalizeTitle(item.originalTitle) === title)
  const yearMatches = year !== null && item.releaseYear === String(year)
  if (titleMatches && yearMatches) return 'title_and_year'
  if (titleMatches) return 'title'
  if (yearMatches) return 'year'
  return 'search'
}

export function normalizeTitle(value: string): string {
  return foldHanScript(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function rankAlbumCandidates(
  guess: StorageScanFileGuess,
  results: readonly MusicAlbumSearchItem[],
): StorageScanFileCandidate[] {
  const title = normalizeTitle(guess.title)
  const creator = guess.creator ? normalizeTitle(guess.creator) : ''
  return rankWith(results, (album) => {
    const titleMatches = title.length > 0 && titleVariants(album.title).includes(title)
    const artistMatches =
      creator.length > 0 &&
      [album.artist, ...album.artists.map((artist) => artist.name)].some(
        (name) => name !== null && normalizeTitle(name) === creator,
      )
    const yearMatches = guess.year !== null && album.releaseYear === String(guess.year)
    const reason = titleReason(titleMatches, artistMatches, yearMatches)
    return { reason, best: reason === 'title_and_creator' || (reason === 'title_and_year' && !creator) }
  }).map(({ item, reason, best }) => ({ kind: 'album', album: item, reason, best }))
}

export function rankBookCandidates(
  guess: StorageScanFileGuess,
  results: readonly BookSearchItem[],
): StorageScanFileCandidate[] {
  const sides = [guess.title, guess.creator].flatMap((side) => (side ? [normalizeTitle(side)] : []))
  return rankWith(results, (book) => {
    const titles = [book.title, ...book.aliases].flatMap(titleVariants)
    const authors = book.authors.map(normalizeTitle)
    const titleSide = sides.findIndex((side) => side.length > 0 && titles.includes(side))
    const other = sides.length > 1 && titleSide >= 0 ? sides[1 - titleSide] : ''
    const authorMatches =
      other.length > 0 &&
      authors.some((author) => author.length > 0 && (author.includes(other) || other.includes(author)))
    const yearMatches = guess.year !== null && book.firstPublishYear === guess.year
    const reason = titleReason(titleSide >= 0, authorMatches, yearMatches)
    return {
      reason,
      best:
        reason === 'title_and_creator' || ((reason === 'title' || reason === 'title_and_year') && sides.length === 1),
    }
  }).map(({ item, reason, best }) => ({ kind: 'book', book: item, reason, best }))
}

function rankWith<T>(
  results: readonly T[],
  judge: (item: T) => { reason: StorageScanCandidateReason; best: boolean },
): Array<{ item: T; reason: StorageScanCandidateReason; best: boolean }> {
  return results
    .map((item, order) => ({ item, order, ...judge(item) }))
    .sort(
      (a, b) => Number(b.best) - Number(a.best) || REASON_SCORE[b.reason] - REASON_SCORE[a.reason] || a.order - b.order,
    )
    .slice(0, MAX_SCAN_CANDIDATES)
    .map(({ item, reason, best }, index) => ({ item, reason, best: best && index === 0 }))
}

function titleReason(title: boolean, creator: boolean, year: boolean): StorageScanCandidateReason {
  if (title && creator) return 'title_and_creator'
  if (title && year) return 'title_and_year'
  if (title) return 'title'
  if (year) return 'year'
  return 'search'
}

function titleVariants(value: string): string[] {
  const plain = value.replace(/\s*[(（][^)）]*[)）]\s*/gu, ' ')
  const main = plain.split(/[:：]/u)[0] ?? plain
  return [...new Set([value, plain, main].map(normalizeTitle).filter(Boolean))]
}

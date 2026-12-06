import type {
  StorageScanCandidateReason,
  StorageScanCollectionType,
  StorageScanFileCandidate,
  StorageScanFileGuess,
} from '@shared/types/library'
import type { MediaSearchItem } from '@shared/types/metadata'

/** How many guesses the match workspace shows for one file. */
export const MAX_SCAN_CANDIDATES = 4

const REASON_SCORE: Record<StorageScanCandidateReason, number> = {
  title_and_year: 3,
  title: 2,
  year: 1,
  search: 0,
}

/**
 * Ranks what a TMDB search found for an unidentified file: a title that equals the file's title
 * (or its original title) counts most, then a matching year, then the kind the scan expected.
 * The first candidate is the best guess only when its title or year matches.
 */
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

/** Lower case, letters and digits only, so "The.Zone of Interest" equals "the zone of interest". */
export function normalizeTitle(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

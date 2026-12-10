import type { StorageScanCollectionType, StorageScanFileCandidate, StorageScanFileGuess } from '@shared/types/library'
import type { MediaSearchItem } from '@shared/types/metadata'
import { type Candidate, rankCandidates } from '@tftt/airfin-core'
import { MAX_SCAN_CANDIDATES, titleReason } from '../domain/scan-match'

export function rankScanCandidates(
  guess: StorageScanFileGuess,
  collectionType: StorageScanCollectionType,
  results: readonly MediaSearchItem[],
): StorageScanFileCandidate[] {
  const mediaByCandidate = new Map<Candidate<number>, MediaSearchItem>()
  for (const item of results) {
    if (item.kind !== 'movie' && item.kind !== 'tv') continue
    mediaByCandidate.set(videoCandidate(item), item)
  }
  const type = collectionType === 'tvshows' ? 'series' : 'movie'
  return rankCandidates(guess, [...mediaByCandidate.keys()], { type })
    .slice(0, MAX_SCAN_CANDIDATES)
    .map(({ candidate, matchedName, yearMatched }, index) => {
      const reason = titleReason(Boolean(matchedName), false, yearMatched)
      return {
        kind: 'video',
        media: mediaByCandidate.get(candidate)!,
        reason,
        best: index === 0 && reason !== 'search',
      }
    })
}

function videoCandidate(item: MediaSearchItem): Candidate<number> {
  const names: Candidate<number>['names'] = []
  if (item.title.trim()) names.push({ value: item.title, primary: true })
  if (item.originalTitle.trim()) names.push({ value: item.originalTitle })
  return {
    id: item.id,
    names,
    year: item.releaseYear ? Number(item.releaseYear) : undefined,
    type: item.kind === 'tv' ? 'series' : 'movie',
  }
}

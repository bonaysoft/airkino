import type { StorageScanCandidateReason } from '@shared/types/library'

export const MAX_SCAN_CANDIDATES = 4

export function titleReason(title: boolean, creator: boolean, year: boolean): StorageScanCandidateReason {
  if (title && creator) return 'title_and_creator'
  if (title && year) return 'title_and_year'
  if (title) return 'title'
  if (year) return 'year'
  return 'search'
}

// The acquisition face of a media kind (ADR 0024, decision 9): how a download of the kind's works
// is laid out in storage, and what the indexers are searched for to fetch one. It stands on the
// kind's library face; the requests module's face stands on both.

import type { ItemCardsRepo, LibraryKindDeps } from '@server/modules/library'
import type { FulfilmentTarget } from '@shared/fulfilment-rules'
import type { IndexerMediaKind } from '@shared/types/acquisition'
import type { BookFormat } from '@shared/types/library'
import type { MediaSearchItem } from '@shared/types/metadata'
import type { ArchiveSubject } from '../../domain/archive-layout'
import type { DownloadRecord, IndexerSearchInput } from '../../ports'

/** What a kind's acquisition face reads: what its library face does, and the titles' cards. */
export type AcquisitionKindDeps = LibraryKindDeps & { itemCards: ItemCardsRepo }

/** A film's or series' card from its item, which a use case outside the modules reads. */
export type TitleCardRead = (
  deps: AcquisitionKindDeps,
  title: { kind: 'movie' | 'tv'; tmdbId: number },
) => Promise<MediaSearchItem>

/** What to search the indexers for, to fetch a work. */
export interface SearchPlan {
  mediaKind: IndexerMediaKind
  target: FulfilmentTarget
  inputs: IndexerSearchInput[]
  /** The title is not out yet, so finding nothing is expected. */
  unreleased: boolean
  display: { title: string; year: string | null; imageUrl: string | null }
}

/** What a search is for: a season's episode, or a book's format. */
export interface SearchWanted {
  episode?: { number: number; episodeCount: number | null }
  bookFormat: BookFormat
}

export interface AcquisitionKind {
  readonly id: 'video' | 'music' | 'book'
  /** How a download's files are laid out in storage; null when the download is not this kind's. */
  archiveSubject(deps: AcquisitionKindDeps, download: DownloadRecord): Promise<ArchiveSubject | null>
  /** What fetching one of this kind's works searches for. */
  searchPlan(
    deps: AcquisitionKindDeps,
    work: { mediaKey: string; seasonNumber: number | null },
    wanted: SearchWanted,
  ): Promise<SearchPlan>
}

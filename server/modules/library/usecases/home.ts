import type { RecentLibraryTitles } from '@shared/types/library'
import { latestEpisodeAddition } from '../domain/library-title'
import type { LibraryDeps } from './deps'
import { listLibraryTitles } from './library-titles'
import { titleCards } from './title-cards'

export async function listRecentLibraryTitles(deps: LibraryDeps, limit: number): Promise<RecentLibraryTitles> {
  const { items } = await listLibraryTitles(deps, { kind: 'all', sort: 'added' })
  const recent = items.slice(0, limit)
  const seriesIds = recent.filter((item) => item.kind === 'tv').map((item) => item.id)
  const [files, summaries] = await Promise.all([
    deps.mediaFilesRepo.listByTitles('series', seriesIds),
    titleCards(
      deps,
      recent.map(({ kind, id }) => ({ kind, tmdbId: id })),
    ),
  ])
  return {
    items: recent.map((item) => ({
      ...item,
      media: summaries.get(item.mediaKey) ?? item.media,
      newEpisodes: item.kind === 'tv' ? latestEpisodeAddition(files.filter((file) => file.tmdbId === item.id)) : null,
    })),
  }
}

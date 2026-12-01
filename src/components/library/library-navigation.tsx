import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader, PageHeaderCount, SegmentedLinks, ToolbarSpacer } from '@/components/app-shell/page-header'
import { useLibrary } from '@/contexts/library'
import { listMusicCollections } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export type LibrarySection = 'media' | 'music' | 'books'

/** The library page header: switches collections by address and hosts each collection's controls. */
export function LibraryHeader({
  section,
  count,
  controls,
}: {
  section: LibrarySection
  count: number
  controls?: ReactNode
}) {
  const { t } = useTranslation()
  const counts = useLibrarySectionCounts()

  return (
    <PageHeader
      title={t('library')}
      meta={<PageHeaderCount label={t('resultCount', { count })}>{count}</PageHeaderCount>}
      toolbar={
        <>
          <SegmentedLinks
            label={t('librarySections')}
            items={[
              { to: '/library/media', label: t('filmAndTv'), active: section === 'media', count: counts.media },
              { to: '/library/music', label: t('music'), active: section === 'music', count: counts.music },
              { to: '/library/books', label: t('books'), active: section === 'books', count: counts.books },
            ]}
          />
          <ToolbarSpacer />
          {controls}
        </>
      }
    />
  )
}

function useLibrarySectionCounts() {
  const { items } = useLibrary()
  const playlists = useMusicCollections('playlist')
  const albums = useMusicCollections('album')

  return {
    media: items.filter((item) => (item.kind === 'movie' || item.kind === 'tv') && item.savedAt).length,
    music: (playlists.data?.length ?? 0) + (albums.data?.length ?? 0),
    books: items.filter((item) => item.kind === 'book' && item.savedAt).length,
  }
}

export function useMusicCollections(kind: 'playlist' | 'album') {
  return useQuery({
    queryKey: queryKeys.music.library(kind),
    queryFn: async () => (await listMusicCollections(kind)).items,
  })
}

import { novelPath } from '@shared/novels'
import type { LibraryStateItem, NovelPlatform, NovelSearchItem, NovelStatus } from '@shared/types'
import { useTranslation } from 'react-i18next'
import { BookPoster } from '@/components/books/books-chrome'
import { NovelAttribution } from '@/components/novels/novel-attribution'
import { KindHeader } from '@/components/title/films-chrome'

export type NovelsTab = 'discover' | 'saved'

export const novelsTabPaths: Record<NovelsTab, string> = {
  discover: '/novels/discover',
  saved: '/novels/saved',
}

export function NovelsHeader({ tab, discover = true }: { tab: NovelsTab; discover?: boolean }) {
  const { t } = useTranslation()
  const tabs: Array<[NovelsTab, string]> = [
    ['discover', t('filmsTabDiscover')],
    ['saved', t('filmsTabSaved')],
  ]
  return (
    <KindHeader
      title={t('navNovels')}
      tabs={tabs
        .filter(([key]) => discover || key !== 'discover')
        .map(([key, label]) => ({ to: novelsTabPaths[key], label, current: key === tab }))}
    />
  )
}

type Translate = (key: string, options?: Record<string, unknown>) => string

export function platformName(platform: NovelPlatform, t: Translate): string {
  return t(`novelPlatform.${platform}`)
}

export function statusLabel(status: NovelStatus | null, t: Translate): string | null {
  return status ? t(`novelStatus.${status}`) : null
}

/** A character count the way the reader's language says it: `447万字`, `4.5M characters`. */
export function wordsLabel(words: number | null, language: string, t: Translate): string | null {
  if (words === null) return null
  const count = new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(words)
  return t('novelWords', { count })
}

/** A novel's poster: the cover with the save mark, the title, the author and its platform. */
export function NovelPoster({
  novel,
}: {
  novel: Pick<NovelSearchItem, 'mediaKey' | 'title' | 'author' | 'coverUrl' | 'platform' | 'status' | 'attributionUrl'>
}) {
  const { t } = useTranslation()
  return (
    <div className="min-w-0">
      <BookPoster
        to={novelPath(novel.mediaKey)}
        mediaKey={novel.mediaKey}
        kind="novel"
        title={novel.title}
        author={novel.author || null}
        coverUrl={novel.coverUrl}
        sub={[platformName(novel.platform, t), statusLabel(novel.status, t)].filter(Boolean).join(' · ')}
      />
      {novel.attributionUrl ? <NovelAttribution href={novel.attributionUrl} /> : null}
    </div>
  )
}

export function SavedNovelPoster({ item }: { item: LibraryStateItem }) {
  const card = item.readingCard
  if (card?.kind !== 'novel') {
    return (
      <BookPoster
        to={novelPath(item.mediaKey)}
        mediaKey={item.mediaKey}
        kind="novel"
        title={item.mediaKey.split(':').at(-1) ?? item.mediaKey}
        author={null}
        coverUrl={null}
      />
    )
  }
  return <NovelPoster novel={{ ...card, mediaKey: item.mediaKey }} />
}

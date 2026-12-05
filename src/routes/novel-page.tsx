import { novelKeyFromSlug } from '@shared/novels'
import type { NovelChapter, NovelDetails } from '@shared/types'
import { Bell, BellRing, ChevronRight, ExternalLink, Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import { BookCover, BookMarkIcon } from '@/components/books/books-chrome'
import { NovelAttribution } from '@/components/novels/novel-attribution'
import { platformName, statusLabel, wordsLabel } from '@/components/novels/novels-chrome'
import { EmptyList } from '@/components/title/films-chrome'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibrary } from '@/contexts/library'
import {
  useMarkNovelSeen,
  useNovel,
  useNovelChapters,
  useNovelFollows,
  useNovelFollowToggle,
} from '@/hooks/use-novel-queries'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ActionSibling, brandClassName, primaryClassName, TopBar } from '@/routes/title-page'

/**
 * A web novel (`/novels/<platform>-<id>`): its details and its chapters by volume. Each chapter
 * opens on the novel's platform, where it is read; Airkino gets no text (ADR 0018).
 */
export function NovelPage() {
  const { t } = useTranslation()
  const { slug = '' } = useParams()
  const mediaKey = novelKeyFromSlug(slug)
  const details = useNovel(mediaKey)
  const chapters = useNovelChapters(mediaKey)

  if (mediaKey && details.isPending) return <NovelSkeleton />
  const novel = details.data
  if (!mediaKey || !novel) {
    const missing = !mediaKey || (details.error instanceof ApiError && details.error.status === 404)
    return (
      <>
        <TopBar />
        <div className="pt-16">
          <EmptyList>{missing ? t('mediaNotFound') : t('novelLoadFailed')}</EmptyList>
        </div>
      </>
    )
  }
  return (
    <div className="relative">
      <TopBar />
      <NovelHero novel={novel} chapters={chapters.data ?? null} />
      <section aria-label={t('bookChapters')} className="px-4 pb-12 sm:px-[56px]">
        <h2 className="mb-1 font-bold text-[20px] text-ink">{t('bookChapters')}</h2>
        {chapters.isPending ? <ChaptersSkeleton /> : null}
        {chapters.error ? <p className="py-6 text-[15px] text-ink-2">{t('novelChaptersFailed')}</p> : null}
        {chapters.data ? <ChapterVolumes chapters={chapters.data} /> : null}
      </section>
    </div>
  )
}

function NovelHero({ novel, chapters }: { novel: NovelDetails; chapters: NovelChapter[] | null }) {
  const { t, i18n } = useTranslation()
  const library = useLibrary()
  const input = {
    mediaKey: novel.mediaKey,
    kind: 'novel' as const,
    readingPreview: { title: novel.title, coverUrl: novel.coverUrl },
  }
  const status = library.getResourceStatus(input)
  const platform = platformName(novel.platform, t)
  const count = chapters?.length ?? novel.chapterCount
  const meta = [
    platform,
    statusLabel(novel.status, t),
    wordsLabel(novel.words, i18n.language, t),
    count ? t('novelChapterCount', { count }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  // The list knows whether the latest chapter is paid, which decides where 晋江 serves it.
  const lastChapter = chapters?.at(-1)
  const latest = novel.latestChapter ?? lastChapter
  const latestUrl =
    chapters?.find((chapter) => chapter.id === latest?.id)?.url ??
    (novel.platform === 'jjwxc' ? novel.url : latest?.url)
  return (
    <div className="relative isolate grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-6 sm:grid-cols-[200px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] sm:pb-9 lg:grid-cols-[260px_1fr] lg:gap-11">
      {novel.coverUrl ? (
        // An image, not a CSS background, so that it is asked for without a referrer, as 晋江's host requires.
        <img
          src={novel.coverUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 -z-10 size-full object-cover opacity-30 blur-[70px] saturate-[1.2] [mask-image:linear-gradient(black_30%,transparent)]"
        />
      ) : null}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,var(--ground),color-mix(in_srgb,var(--ground)_20%,transparent))]"
      />
      <BookCover
        url={novel.coverUrl}
        className="mx-auto aspect-[2/3] w-[180px] rounded-lg shadow-[0_24px_60px_color-mix(in_srgb,var(--shadow)_55%,transparent)] sm:mx-0 sm:w-[200px] lg:w-[260px]"
      />
      <div className="min-w-0">
        <h1 className="font-bold text-[34px] text-ink leading-none tracking-[-0.02em] sm:text-[52px]">{novel.title}</h1>
        <div className="mt-2.5 font-semibold text-[17px] text-ink">{novel.author || t('unknown')}</div>
        <div className="mt-2.5 text-[14px] text-ink-2 tabular-nums">{meta}</div>
        {novel.tags.length > 0 ? (
          <ul aria-label={t('novelTags')} className="mt-3 flex flex-wrap gap-1.5">
            {novel.tags.map((tag) => (
              <li key={tag} className="rounded-md bg-glass px-2 py-0.5 text-[13px] text-ink-2">
                {tag}
              </li>
            ))}
          </ul>
        ) : null}
        {latest ? (
          <a
            href={latestUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3.5 flex max-w-full items-center gap-1.5 text-[14px] text-ink-2 hover:text-ink"
          >
            <span className="shrink-0 font-semibold text-ink">{t('novelLatest')}</span>
            <span className="truncate">{latest.title}</span>
            {latest.publishedAt ? (
              <span className="shrink-0 text-ink-3 tabular-nums">
                · {formatDate(latest.publishedAt, i18n.language)}
              </span>
            ) : null}
            <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
          </a>
        ) : null}
        <div className="relative mt-6 flex flex-wrap items-start gap-3 sm:flex-nowrap">
          <a
            href={novel.url}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(primaryClassName, brandClassName, 'max-sm:basis-full')}
          >
            <ExternalLink className="size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
            {t('novelReadOn', { platform })}
          </a>
          <ActionSibling
            label={status === 'none' ? t('bookSave') : t('bookUnsave')}
            pressed={status !== 'none'}
            aria-pressed={status !== 'none'}
            onClick={() => void library.setResourceStatus(input, status === 'none' ? 'saved' : 'none')}
          >
            <BookMarkIcon status={status} className="size-[22px]" />
          </ActionSibling>
          <FollowButton novel={novel} />
        </div>
        {novel.attributionUrl ? (
          <div className="mt-3">
            <NovelAttribution href={novel.attributionUrl} />
          </div>
        ) : null}
        {novel.synopsis ? (
          <p className="mt-[22px] max-w-[62ch] whitespace-pre-line text-[16px] text-ink-2 leading-[1.7]">
            {novel.synopsis}
          </p>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Follow: be told when new chapters appear (ADR 0018). A finished novel has none to come, so it
 * offers no follow. Opening a followed novel clears its new chapters.
 */
function FollowButton({ novel }: { novel: NovelDetails }) {
  const { t } = useTranslation()
  const follows = useNovelFollows()
  const toggle = useNovelFollowToggle()
  const follow = follows.data?.find((item) => item.mediaKey === novel.mediaKey && item.endedAt === null) ?? null
  useMarkNovelSeen(follow ? novel.mediaKey : null, follow?.newChapters ?? 0)
  if (!follows.data || (!follow && novel.status === 'finished')) return null
  const following = follow !== null
  return (
    <ActionSibling
      label={following ? t('novelFollowing') : t('novelFollow')}
      title={following ? t('novelFollowingHint') : t('novelFollowHint')}
      pressed={following}
      aria-pressed={following}
      disabled={toggle.isPending}
      onClick={() =>
        toggle.mutate(
          { mediaKey: novel.mediaKey, follow: !following },
          {
            onSuccess: () => toast.success(t(following ? 'novelUnfollowed' : 'novelFollowed', { title: novel.title })),
            onError: (error) => toast.error(error instanceof Error ? error.message : t('novelFollowFailed')),
          },
        )
      }
    >
      {following ? (
        <BellRing className="size-[22px]" aria-hidden="true" />
      ) : (
        <Bell className="size-[22px]" aria-hidden="true" />
      )}
    </ActionSibling>
  )
}

interface Volume {
  name: string | null
  /** Where the volume's first chapter falls in the whole list, counting from 0. */
  start: number
  chapters: NovelChapter[]
}

/** Consecutive chapters that share a volume, in their order. */
export function groupByVolume(chapters: NovelChapter[]): Volume[] {
  const volumes: Volume[] = []
  chapters.forEach((chapter, index) => {
    const last = volumes.at(-1)
    if (last && last.name === chapter.volume) last.chapters.push(chapter)
    else volumes.push({ name: chapter.volume, start: index, chapters: [chapter] })
  })
  return volumes
}

/** The chapters by volume. The first and the latest volume start open; the others fold. */
function ChapterVolumes({ chapters }: { chapters: NovelChapter[] }) {
  const { t, i18n } = useTranslation()
  const volumes = groupByVolume(chapters)
  if (volumes.length === 0) return <p className="py-6 text-[15px] text-ink-2">{t('novelNoChapters')}</p>
  return (
    <div className="divide-y divide-line">
      {volumes.map((volume, index) => (
        <details key={`${volume.start}`} open={index === 0 || index === volumes.length - 1} className="group py-2">
          <summary className="flex cursor-pointer list-none items-center gap-2 py-2 font-semibold text-[16px] text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="size-4 shrink-0 text-ink-3 transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            <span className="truncate">{volume.name ?? t('novelUntitledVolume')}</span>
            <span className="shrink-0 font-normal text-[14px] text-ink-3 tabular-nums">
              {t('novelChapterCount', { count: volume.chapters.length })}
            </span>
          </summary>
          <ol className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
            {volume.chapters.map((chapter, offset) => (
              <li key={chapter.id}>
                <a
                  href={chapter.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="grid h-11 grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2 rounded-[10px] px-2 text-[15px] text-ink hover:bg-glass"
                >
                  <span className="text-[13px] text-ink-3 tabular-nums">{volume.start + offset + 1}</span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">{chapter.title}</span>
                    {chapter.vip ? (
                      <span
                        title={t('novelVipHint')}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded bg-glass px-1.5 font-semibold text-[11px] text-ink-2 leading-[18px]"
                      >
                        <Lock className="size-3" aria-hidden="true" />
                        {t('novelVip')}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-[13px] text-ink-3 tabular-nums">
                    {chapter.publishedAt ? formatDate(chapter.publishedAt, i18n.language) : ''}
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </div>
  )
}

function formatDate(value: string, language: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(date)
}

function ChaptersSkeleton() {
  return (
    <div aria-busy="true" className="grid gap-2 py-2">
      {Array.from({ length: 8 }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
        <Skeleton key={index} className="h-9 w-full rounded-[10px] bg-glass" />
      ))}
    </div>
  )
}

function NovelSkeleton() {
  return (
    <div className="relative">
      <TopBar />
      <div className="grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-6 sm:grid-cols-[200px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] lg:grid-cols-[260px_1fr]">
        <Skeleton className="mx-auto aspect-[2/3] w-[180px] rounded-lg bg-glass sm:mx-0 sm:w-[200px] lg:w-[260px]" />
        <div>
          <Skeleton className="h-12 w-2/3 bg-glass" />
          <Skeleton className="mt-4 h-5 w-1/3 bg-glass" />
          <Skeleton className="mt-6 h-[52px] w-56 rounded-xl bg-glass" />
        </div>
      </div>
    </div>
  )
}

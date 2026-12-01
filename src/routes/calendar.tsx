import type { CalendarEntry } from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import {
  PageHeader,
  PageHeaderCount,
  SegmentedControl,
  ToolbarDivider,
  ToolbarSpacer,
} from '@/components/app-shell/page-header'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { getTmdbLanguage } from '@/i18n'
import { listCalendarEntries } from '@/lib/api'
import {
  type CalendarKindFilter,
  type CalendarPeriod,
  type CalendarView,
  calendarDays,
  calendarEntryHref,
  calendarKindFilters,
  calendarMonthWeeks,
  calendarPeriod,
  countCalendarKinds,
  formatEpisodeNumber,
  groupCalendarEntries,
  parseCalendarDate,
  parseCalendarKind,
  parseCalendarView,
  shiftCalendarAnchor,
  todayCalendarDate,
} from '@/lib/calendar'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

const navButtonClassName = 'h-[34px] shrink-0 rounded-[10px] bg-card'

export function CalendarPage() {
  const { i18n, t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const view = parseCalendarView(searchParams.get('view'))
  const kind = parseCalendarKind(searchParams.get('kind'))
  const today = todayCalendarDate()
  const anchor = parseCalendarDate(searchParams.get('date')) ?? today
  const period = calendarPeriod(view, anchor)
  const language = getTmdbLanguage(i18n.language)
  const range = { from: period.from, to: period.to }
  const calendar = useQuery({
    queryKey: queryKeys.library.calendar(range, language),
    queryFn: () => listCalendarEntries({ ...range, language }),
  })
  const entries = calendar.data ?? []
  const counts = countCalendarKinds(entries)
  const visible = kind === 'all' ? entries : entries.filter((entry) => entry.kind === kind)

  function update(next: { view?: CalendarView; date?: string | null; kind?: CalendarKindFilter }) {
    const params = new URLSearchParams()
    const nextView = next.view ?? view
    const nextDate = next.date === undefined ? searchParams.get('date') : next.date
    const nextKind = next.kind ?? kind
    if (nextView !== 'month') params.set('view', nextView)
    if (nextDate && nextDate !== today) params.set('date', nextDate)
    if (nextKind !== 'all') params.set('kind', nextKind)
    setSearchParams(params)
  }

  return (
    <>
      <PageHeader
        title={t('calendar')}
        meta={
          calendar.data ? (
            <PageHeaderCount>
              {t(period.unit === 'week' ? 'calendarWeekCount' : 'calendarMonthCount', { count: entries.length })}
            </PageHeaderCount>
          ) : null
        }
        toolbar={
          <>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className={cn(navButtonClassName, 'w-[34px]')}
              aria-label={t('calendarPrevious')}
              onClick={() => update({ date: shiftCalendarAnchor(view, anchor, -1) })}
            >
              <ChevronLeft />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className={cn(navButtonClassName, 'w-[34px]')}
              aria-label={t('calendarNext')}
              onClick={() => update({ date: shiftCalendarAnchor(view, anchor, 1) })}
            >
              <ChevronRight />
            </Button>
            <h2 className="mx-1 shrink-0 font-semibold text-[15px] tabular-nums" aria-live="polite">
              {formatPeriod(period, i18n.language)}
            </h2>
            <Button
              type="button"
              variant="outline"
              className={navButtonClassName}
              onClick={() => update({ date: null })}
            >
              {t('calendarToday')}
            </Button>
            <ToolbarDivider />
            <SegmentedControl
              label={t('calendarViews')}
              value={view}
              options={[
                { value: 'month', label: t('calendarViewMonth') },
                { value: 'week', label: t('calendarViewWeek') },
                { value: 'list', label: t('calendarViewList') },
              ]}
              onValueChange={(value) => update({ view: value })}
            />
            <ToolbarSpacer />
            <SegmentedControl
              label={t('calendarKinds')}
              value={kind}
              options={calendarKindFilters.map((value) => ({
                value,
                label: t(kindLabelKey[value]),
                count: calendar.data ? counts[value] : undefined,
              }))}
              onValueChange={(value) => update({ kind: value })}
            />
          </>
        }
      />
      <div className="mx-auto w-full min-w-0 max-w-[1680px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        {calendar.error ? (
          <Card className="border-destructive/30 bg-destructive/5 p-5 text-destructive">
            {calendar.error instanceof Error ? calendar.error.message : t('calendarLoadFailed')}
          </Card>
        ) : null}
        {calendar.isLoading ? <Skeleton className="h-[560px] w-full rounded-2xl" /> : null}
        {calendar.data && visible.length === 0 ? <EmptyCalendar /> : null}
        {calendar.data && visible.length > 0 ? (
          <CalendarBody view={view} period={period} entries={visible} today={today} />
        ) : null}
      </div>
    </>
  )
}

const kindLabelKey: Record<CalendarKindFilter, string> = {
  all: 'all',
  movie: 'movies',
  series: 'series',
  animation: 'animations',
}

function formatPeriod(period: CalendarPeriod, language: string): string {
  if (period.unit === 'month') {
    return new Intl.DateTimeFormat(language, { year: 'numeric', month: 'long' }).format(dayjs(period.from).toDate())
  }
  const day = new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric' })
  return `${day.format(dayjs(period.from).toDate())} – ${day.format(dayjs(period.to).toDate())}`
}

function CalendarBody({
  view,
  period,
  entries,
  today,
}: {
  view: CalendarView
  period: CalendarPeriod
  entries: CalendarEntry[]
  today: string
}) {
  const byDate = useMemo(() => groupCalendarEntries(entries), [entries])
  if (view === 'week') return <WeekView period={period} byDate={byDate} today={today} />
  if (view === 'list') return <ListView byDate={byDate} today={today} />
  return <MonthView period={period} byDate={byDate} today={today} />
}

function useDayLabels() {
  const { i18n } = useTranslation()
  return useMemo(() => {
    const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' })
    const full = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full' })
    const short = new Intl.DateTimeFormat(i18n.language, { month: 'short', day: 'numeric' })
    return {
      weekday: (date: string) => weekday.format(dayjs(date).toDate()),
      full: (date: string) => full.format(dayjs(date).toDate()),
      short: (date: string) => short.format(dayjs(date).toDate()),
    }
  }, [i18n.language])
}

function MonthView({
  period,
  byDate,
  today,
}: {
  period: CalendarPeriod
  byDate: Map<string, CalendarEntry[]>
  today: string
}) {
  const labels = useDayLabels()
  const weeks = calendarMonthWeeks(period)
  return (
    <div className="overflow-hidden rounded-2xl bg-border ring-1 ring-border">
      <div className="grid grid-cols-7 gap-px border-b" aria-hidden="true">
        {(weeks[0] ?? []).map((date) => (
          <div
            key={`weekday-${date}`}
            className="bg-card bg-linear-to-b from-muted/40 to-muted/40 px-1.5 py-2.5 font-semibold text-muted-foreground text-xs sm:px-3"
          >
            {labels.weekday(date)}
          </div>
        ))}
      </div>
      <ol className="grid grid-cols-7 gap-px">
        {weeks.flat().map((date) => {
          const inPeriod = date >= period.from && date <= period.to
          return (
            <li
              key={date}
              aria-label={labels.full(date)}
              className={cn(
                'flex min-h-[84px] min-w-0 flex-col gap-1.5 bg-card p-1 sm:min-h-[118px] sm:p-2',
                !inPeriod && 'bg-linear-to-b from-muted/40 to-muted/40',
              )}
            >
              <DayNumber date={date} today={date === today} muted={!inPeriod} />
              {inPeriod
                ? (byDate.get(date) ?? []).map((entry) => <CalendarEntryLink key={entry.id} entry={entry} />)
                : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function DayNumber({ date, today, muted }: { date: string; today: boolean; muted?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-1.5">
      <span
        className={cn(
          'font-semibold text-[13px] tabular-nums',
          muted && 'text-muted-foreground/60',
          today && 'inline-grid size-6 place-items-center rounded-full bg-primary text-primary-foreground',
        )}
      >
        {dayjs(date).date()}
      </span>
      {today ? (
        <span className="hidden font-semibold text-[11px] text-primary sm:inline">{t('calendarToday')}</span>
      ) : null}
    </div>
  )
}

function WeekView({
  period,
  byDate,
  today,
}: {
  period: CalendarPeriod
  byDate: Map<string, CalendarEntry[]>
  today: string
}) {
  const labels = useDayLabels()
  return (
    <ol className="grid gap-px overflow-hidden rounded-2xl bg-border ring-1 ring-border md:grid-cols-7">
      {calendarDays(period.from, period.to).map((date) => (
        <li
          key={date}
          aria-label={labels.full(date)}
          className="flex min-w-0 flex-col gap-2 bg-card p-3 md:min-h-[420px]"
        >
          <div className="flex items-center gap-2">
            <span className="font-semibold text-muted-foreground text-xs">{labels.weekday(date)}</span>
            <DayNumber date={date} today={date === today} />
          </div>
          {(byDate.get(date) ?? []).map((entry) => (
            <CalendarEntryLink key={entry.id} entry={entry} size="lg" />
          ))}
        </li>
      ))}
    </ol>
  )
}

function ListView({ byDate, today }: { byDate: Map<string, CalendarEntry[]>; today: string }) {
  const { t } = useTranslation()
  const labels = useDayLabels()
  return (
    <div className="flex flex-col gap-5">
      {[...byDate].map(([date, entries]) => (
        <section key={date} aria-label={labels.full(date)} className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 px-1 font-semibold text-sm">
            {labels.full(date)}
            {date === today ? <span className="text-primary text-xs">{t('calendarToday')}</span> : null}
          </h3>
          <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border">
            {entries.map((entry) => (
              <Link
                key={entry.id}
                to={calendarEntryHref(entry)}
                className="flex items-center gap-4 border-t px-4 py-3 first:border-t-0 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none sm:px-5"
              >
                <Poster entry={entry} size="lg" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-[14.5px]">{entry.title}</span>
                  <span className="block truncate text-[12.5px] text-muted-foreground">
                    <EntryDetail entry={entry} withEpisodeTitle />
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 font-medium text-muted-foreground text-xs">
                  {t(kindLabelKey[entry.kind])}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function CalendarEntryLink({ entry, size = 'sm' }: { entry: CalendarEntry; size?: 'sm' | 'lg' }) {
  return (
    <Link
      to={calendarEntryHref(entry)}
      className="flex min-w-0 items-center gap-2 rounded-[9px] bg-muted/60 p-1 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Poster entry={entry} size={size} />
      <span className={cn('min-w-0 leading-tight', size === 'sm' && 'max-sm:sr-only')}>
        <span className="block truncate font-semibold text-[12.5px]">{entry.title}</span>
        <span className="block truncate text-[11.5px] text-muted-foreground">
          <EntryDetail entry={entry} />
        </span>
      </span>
    </Link>
  )
}

function Poster({ entry, size }: { entry: CalendarEntry; size: 'sm' | 'lg' }) {
  return (
    <span
      className={cn(
        'shrink-0 overflow-hidden bg-muted ring-1 ring-foreground/5',
        size === 'sm' ? 'h-8 w-[22px] rounded-[5px]' : 'h-[58px] w-10 rounded-lg',
      )}
    >
      {entry.posterUrl ? <img src={entry.posterUrl} alt="" loading="lazy" className="size-full object-cover" /> : null}
    </span>
  )
}

function EntryDetail({ entry, withEpisodeTitle = false }: { entry: CalendarEntry; withEpisodeTitle?: boolean }) {
  const { t } = useTranslation()
  if (entry.type === 'release') return t(releaseLabelKey[entry.release])
  return [
    formatEpisodeNumber(entry),
    withEpisodeTitle ? entry.episodeTitle : null,
    entry.seasonFinale ? t('calendarSeasonFinale') : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

const releaseLabelKey = {
  theatrical: 'calendarReleaseTheatrical',
  digital: 'calendarReleaseDigital',
  physical: 'calendarReleasePhysical',
} as const

function EmptyCalendar() {
  const { t } = useTranslation()
  return (
    <Empty className="min-h-[360px] border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CalendarDays />
        </EmptyMedia>
        <EmptyTitle>{t('calendarEmpty')}</EmptyTitle>
        <EmptyDescription>{t('calendarEmptyDescription')}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

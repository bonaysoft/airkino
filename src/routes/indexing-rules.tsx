import {
  AUDIOBOOK_FORMATS,
  type AudiobookFormat,
  EBOOK_FORMATS,
  type EbookFormat,
  type FulfilmentRules,
  MUSIC_FORMATS,
  type MusicFormat,
  pickRelease,
  RETRY_INTERVALS,
  releaseFacts,
  SUBTITLE_PREFERENCES,
  VIDEO_TIERS,
  type VideoTier,
} from '@shared/fulfilment-rules'
import { buildTmdbMediaKey } from '@shared/media-key'
import type { MediaSearchItem } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, LoaderCircle, Plus, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { getTmdbLanguage } from '@/i18n'
import {
  addNeverGet,
  getFulfilmentRules,
  getRulesPreview,
  listNeverGet,
  removeNeverGet,
  saveFulfilmentRules,
  searchMedia,
} from '@/lib/api'
import { cn, formatBytes } from '@/lib/utils'

type Translate = (key: string, options?: Record<string, unknown>) => string

const rulesKey = ['fulfilment-rules'] as const
const neverGetKey = ['never-get'] as const
const SEEDERS = [0, 1, 3, 5, 10, 20, 50]
const SIZES = [4, 8, 15, 30, 60, null] as const

/**
 * Indexing → Rules (admin-indexers.html?tab=rules): one paragraph per media kind, each setting
 * an inline token. Every change saves at once, and the preview below a paragraph applies the
 * edited rules to the releases found for a sample title, so it follows every change.
 */
export function RulesTab() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const saved = useQuery({ queryKey: rulesKey, queryFn: getFulfilmentRules })
  const [rules, setRules] = useState<FulfilmentRules | null>(null)
  const save = useMutation({
    mutationFn: saveFulfilmentRules,
    onSuccess: (next) => queryClient.setQueryData(rulesKey, next),
    onError: (error) => toast.error(error instanceof Error ? error.message : t('rulesSaveFailed')),
  })

  useEffect(() => {
    if (saved.data && !rules) setRules(saved.data)
  }, [saved.data, rules])

  function change(next: FulfilmentRules) {
    setRules(next)
    save.mutate(next)
  }

  if (saved.error) {
    return (
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-4 sm:px-6 lg:px-8">
        <p role="alert" className="text-[#f08a7e]">
          {saved.error instanceof Error ? saved.error.message : t('rulesLoadFailed')}
        </p>
      </main>
    )
  }
  if (!rules) {
    return (
      <main className="mx-auto grid w-full max-w-[1180px] gap-4 px-4 pt-4 sm:px-6 lg:px-8">
        <Skeleton className="h-40 rounded-[14px]" />
        <Skeleton className="h-24 rounded-[14px]" />
      </main>
    )
  }

  const video = rules.video
  const setVideo = (patch: Partial<FulfilmentRules['video']>) => change({ ...rules, video: { ...video, ...patch } })
  const setMusic = (patch: Partial<FulfilmentRules['music']>) =>
    change({ ...rules, music: { ...rules.music, ...patch } })
  const setBook = (patch: Partial<FulfilmentRules['book']>) => change({ ...rules, book: { ...rules.book, ...patch } })
  const tierOptions = (allowNone: boolean) => [
    ...VIDEO_TIERS.map((tier) => ({ value: tier, label: tierLabel(tier, t) })),
    ...(allowNone ? [{ value: '', label: t('rulesTierNone') }] : []),
  ]
  const tierAt = (index: number) => video.tiers[index] ?? ''
  const setTier = (index: number, value: string) => {
    const tiers = [...video.tiers] as Array<VideoTier | null>
    tiers[index] = (value || null) as VideoTier | null
    while (tiers.length > 1 && tiers.at(-1) === null) tiers.pop()
    setVideo({ tiers: tiers as FulfilmentRules['video']['tiers'] })
  }

  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1180px] flex-col px-4 pt-4 pb-14 sm:px-6 lg:px-8">
      <SectionTitle right={save.isPending ? <span className="text-[13px] text-ink-3">{t('rulesSaving')}</span> : null}>
        {t('rulesVideo')}
      </SectionTitle>
      <Card>
        <Sentence
          text={t('rulesVideoSentence')}
          tokens={{
            tier0: (
              <Token
                label={t('rulesTokenTier0')}
                value={tierAt(0)}
                options={tierOptions(false)}
                onChange={(v) => setTier(0, v)}
              />
            ),
            tier1: (
              <Token
                label={t('rulesTokenTier1')}
                value={tierAt(1)}
                options={tierOptions(true)}
                onChange={(v) => setTier(1, v)}
              />
            ),
            tier2: (
              <Token
                label={t('rulesTokenTier2')}
                value={tierAt(2)}
                options={tierOptions(true)}
                onChange={(v) => setTier(2, v)}
              />
            ),
            playable: (
              <Token
                label={t('rulesTokenPlayable')}
                value={video.preferBrowserPlayable ? 'yes' : 'no'}
                options={[
                  { value: 'yes', label: t('rulesPlayableFirst') },
                  { value: 'no', label: t('rulesPlayableAny') },
                ]}
                onChange={(v) => setVideo({ preferBrowserPlayable: v === 'yes' })}
              />
            ),
            seeders: (
              <Token
                label={t('rulesTokenSeeders')}
                value={String(video.minSeeders)}
                options={SEEDERS.map((value) => ({ value: String(value), label: t('rulesSeeders', { count: value }) }))}
                onChange={(v) => setVideo({ minSeeders: Number(v) })}
              />
            ),
            size: (
              <Token
                label={t('rulesTokenSize')}
                value={video.maxSizeGb === null ? '' : String(video.maxSizeGb)}
                options={SIZES.map((value) => ({
                  value: value === null ? '' : String(value),
                  label: value === null ? t('rulesSizeAny') : `${value} GB`,
                }))}
                onChange={(v) => setVideo({ maxSizeGb: v ? Number(v) : null })}
              />
            ),
            audio: (
              <Token
                label={t('rulesTokenAudio')}
                value={video.audio}
                options={[
                  { value: 'original', label: t('rulesAudioOriginal') },
                  { value: 'any', label: t('rulesAudioAny') },
                ]}
                onChange={(v) => setVideo({ audio: v as FulfilmentRules['video']['audio'] })}
              />
            ),
            subtitles: (
              <Token
                label={t('rulesTokenSubtitles')}
                value={video.subtitles}
                options={SUBTITLE_PREFERENCES.map((value) => ({ value, label: t(`rulesSubtitles_${value}`) }))}
                onChange={(v) => setVideo({ subtitles: v as FulfilmentRules['video']['subtitles'] })}
              />
            ),
            excluded: (
              <WordsToken
                label={t('rulesTokenExcluded')}
                words={video.excludedWords}
                onChange={(excludedWords) => setVideo({ excludedWords })}
              />
            ),
            upgrade: (
              <Token
                label={t('rulesTokenUpgrade')}
                value={video.upgrade ? 'yes' : 'no'}
                options={[
                  { value: 'yes', label: t('rulesUpgradeReplace') },
                  { value: 'no', label: t('rulesUpgradeNever') },
                ]}
                onChange={(v) => setVideo({ upgrade: v === 'yes' })}
              />
            ),
            ceiling: (
              <Token
                label={t('rulesTokenCeiling')}
                value={video.upgradeCeiling}
                options={tierOptions(false)}
                onChange={(v) => setVideo({ upgradeCeiling: v as VideoTier })}
              />
            ),
            retry: (
              <Token
                label={t('rulesTokenRetry')}
                value={video.retryEvery}
                options={RETRY_INTERVALS.map((value) => ({ value, label: t(`rulesRetry_${value}`) }))}
                onChange={(v) => setVideo({ retryEvery: v as FulfilmentRules['video']['retryEvery'] })}
              />
            ),
          }}
        />
        <RulesPreview kind="video" rules={rules} />
      </Card>

      <SectionTitle>{t('rulesMusic')}</SectionTitle>
      <Card>
        <Sentence
          text={t('rulesMusicSentence')}
          tokens={{
            format0: (
              <Token
                label={t('rulesTokenFormat0')}
                value={rules.music.formats[0]}
                options={MUSIC_FORMATS.map((value) => ({ value, label: t(`rulesMusic_${value}`) }))}
                onChange={(v) => setMusic({ formats: [v as MusicFormat, ...rules.music.formats.slice(1)] })}
              />
            ),
            format1: (
              <Token
                label={t('rulesTokenFormat1')}
                value={rules.music.formats[1] ?? ''}
                options={[
                  ...MUSIC_FORMATS.map((value) => ({ value, label: t(`rulesMusic_${value}`) })),
                  { value: '', label: t('rulesTierNone') },
                ]}
                onChange={(v) =>
                  setMusic({
                    formats: (v
                      ? [rules.music.formats[0], v]
                      : [rules.music.formats[0]]) as FulfilmentRules['music']['formats'],
                  })
                }
              />
            ),
            seeders: (
              <Token
                label={t('rulesTokenSeeders')}
                value={String(rules.music.minSeeders)}
                options={SEEDERS.map((value) => ({ value: String(value), label: t('rulesSeeders', { count: value }) }))}
                onChange={(v) => setMusic({ minSeeders: Number(v) })}
              />
            ),
          }}
        />
        <RulesPreview kind="music" rules={rules} />
      </Card>

      <NeverGetSection />

      <SectionTitle>{t('rulesBooks')}</SectionTitle>
      <Card>
        <Sentence
          text={t('rulesBookSentence')}
          tokens={{
            ebook0: (
              <Token
                label={t('rulesTokenEbook0')}
                value={rules.book.ebookFormats[0]}
                options={EBOOK_FORMATS.map((value) => ({ value, label: value.toUpperCase() }))}
                onChange={(v) => setBook({ ebookFormats: [v as EbookFormat, ...rules.book.ebookFormats.slice(1)] })}
              />
            ),
            ebook1: (
              <Token
                label={t('rulesTokenEbook1')}
                value={rules.book.ebookFormats[1] ?? ''}
                options={[
                  ...EBOOK_FORMATS.map((value) => ({ value, label: value.toUpperCase() })),
                  { value: '', label: t('rulesTierNone') },
                ]}
                onChange={(v) =>
                  setBook({
                    ebookFormats: (v
                      ? [rules.book.ebookFormats[0], v]
                      : [rules.book.ebookFormats[0]]) as FulfilmentRules['book']['ebookFormats'],
                  })
                }
              />
            ),
            audiobook: (
              <Token
                label={t('rulesTokenAudiobook')}
                value={rules.book.audiobookFormat}
                options={AUDIOBOOK_FORMATS.map((value) => ({ value, label: t(`rulesAudiobook_${value}`) }))}
                onChange={(v) => setBook({ audiobookFormat: v as AudiobookFormat })}
              />
            ),
          }}
        />
        <RulesPreview kind="book" rules={rules} />
      </Card>
    </main>
  )
}

function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <h3 className="mt-7 mb-3 flex items-center gap-2.5 font-bold text-[16px] text-ink first:mt-0">
      {children}
      {right ? <span className="ml-auto font-normal">{right}</span> : null}
    </h3>
  )
}

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-[14px] bg-glass px-[22px] py-5', className)}>{children}</div>
}

/** A rule sentence: plain text with `[name]` markers replaced by tokens. */
function Sentence({ text, tokens }: { text: string; tokens: Record<string, ReactNode> }) {
  const parts = text.split(/\[(\w+)\]/)
  return (
    <p className="text-[15px] text-ink-2 leading-[2.3]">
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: sentence parts are positional
          <span key={index}>{tokens[part] ?? part}</span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: sentence parts are positional
          <span key={index}>{part}</span>
        ),
      )}
    </p>
  )
}

const tokenClass =
  'relative mx-0.5 inline-flex h-8 items-center rounded-[8px] bg-glass-hover pr-7 pl-2.5 align-middle font-semibold text-[14px] text-ink'

/** A setting inside a sentence (`.tk`): a native select styled as a token. */
function Token({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (value: string) => void
}) {
  return (
    <span className={tokenClass}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="cursor-pointer appearance-none bg-transparent outline-none focus-visible:underline"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-ground-raise text-ink">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 size-3.5 text-ink-3" aria-hidden="true" />
    </span>
  )
}

/** The excluded words, edited as a comma-separated token. */
function WordsToken({
  label,
  words,
  onChange,
}: {
  label: string
  words: string[]
  onChange: (words: string[]) => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(words.join(t('rulesWordSeparator')))
  useEffect(() => setDraft(words.join(t('rulesWordSeparator'))), [words, t])
  function commit() {
    const next = draft
      .split(/[,，、\s]+/)
      .map((word) => word.trim())
      .filter(Boolean)
    if (next.join('|') !== words.join('|')) onChange(next)
  }
  return (
    <span className={cn(tokenClass, 'pr-2.5')}>
      <input
        aria-label={label}
        value={draft}
        size={Math.max(6, draft.length + 1)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
        className="bg-transparent outline-none"
      />
    </span>
  )
}

function tierLabel(tier: VideoTier, t: Translate): string {
  return t(`rulesTier_${tier}`)
}

/**
 * What the rules would choose now for the sample title. The releases are fetched once per kind;
 * the choice is recomputed from the edited rules on every render.
 */
function RulesPreview({ kind, rules }: { kind: 'video' | 'music' | 'book'; rules: FulfilmentRules }) {
  const { t } = useTranslation()
  const preview = useQuery({
    queryKey: ['fulfilment-rules', 'preview', kind] as const,
    queryFn: () => getRulesPreview(kind),
    staleTime: 10 * 60_000,
    retry: false,
  })
  if (preview.isLoading) {
    return (
      <div className="mt-4 flex items-center gap-2 rounded-[10px] bg-[rgba(0,0,0,.18)] px-4 py-3 text-[13px] text-ink-3">
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        {t('rulesPreviewLoading')}
      </div>
    )
  }
  if (preview.error) {
    return (
      <p className="mt-4 rounded-[10px] bg-[rgba(0,0,0,.18)] px-4 py-3 text-[13px] text-ink-3">
        {t('rulesPreviewUnavailable', {
          message: preview.error instanceof Error ? preview.error.message : '',
        })}
      </p>
    )
  }
  const data = preview.data
  if (!data?.sample || !data.target) return null
  const choice = pickRelease(rules, data.target, data.releases)
  const facts = choice ? releaseFacts(choice.release) : null
  return (
    <section
      aria-label={t('rulesPreviewLabel')}
      className="mt-4 flex items-center gap-4 rounded-[10px] bg-[rgba(0,0,0,.18)] px-4 py-3"
    >
      {data.sample.imageUrl ? (
        <img src={data.sample.imageUrl} alt="" className="h-[60px] w-10 shrink-0 rounded-[5px] object-cover" />
      ) : null}
      <div className="min-w-0">
        <small className="block text-[12.5px] text-ink-3">
          {choice
            ? t('rulesPreviewWouldPick', { title: data.sample.title })
            : t('rulesPreviewNothing', { title: data.sample.title, count: data.releases.length })}
        </small>
        {choice && facts ? (
          <>
            <b className="mt-0.5 block font-semibold text-[14px] text-ink">{factsLine(choice.grade, facts, t)}</b>
            <code className="mt-1 block truncate text-[12px] text-ink-3">{choice.release.title}</code>
          </>
        ) : null}
      </div>
    </section>
  )
}

function factsLine(grade: string, facts: ReturnType<typeof releaseFacts>, t: Translate): string {
  const quality = (VIDEO_TIERS as readonly string[]).includes(grade) ? t(`rulesTier_${grade}`) : grade.toUpperCase()
  return [
    quality,
    facts.source,
    facts.hdr && !grade.includes('hdr') ? facts.hdr : null,
    facts.sizeBytes === null ? null : formatBytes(facts.sizeBytes),
    facts.seeders === null ? null : t('rulesPreviewSeeders', { count: facts.seeders }),
    t('rulesPreviewFrom', { indexer: facts.indexer }),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Titles that are never requested or fetched, even from an imported list. */
function NeverGetSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const list = useQuery({ queryKey: neverGetKey, queryFn: listNeverGet })
  const remove = useMutation({
    mutationFn: removeNeverGet,
    onSettled: () => queryClient.invalidateQueries({ queryKey: neverGetKey }),
  })
  const [adding, setAdding] = useState(false)
  return (
    <>
      <SectionTitle
        right={
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-glass px-3 font-medium text-[13px] text-ink hover:bg-glass-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t('rulesNeverGetAdd')}
          </button>
        }
      >
        {t('rulesNeverGet')}
        <small className="font-medium text-[13px] text-ink-3">{t('rulesNeverGetHint')}</small>
      </SectionTitle>
      <Card className="flex flex-wrap items-center gap-2.5">
        {(list.data ?? []).map((entry) => (
          <span
            key={entry.mediaKey}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-glass-hover pr-1 pl-2.5 text-[13px] text-ink"
          >
            {entry.note ? `${entry.title} · ${entry.note}` : entry.title}
            <button
              type="button"
              aria-label={t('rulesNeverGetRemove', { title: entry.title })}
              onClick={() => remove.mutate(entry.mediaKey)}
              className="grid size-5 place-items-center rounded-[4px] text-ink-3 hover:bg-glass hover:text-ink"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        <span className="text-[13px] text-ink-3">
          {list.data?.length ? t('rulesNeverGetElsewhere') : t('rulesNeverGetEmpty')}
        </span>
      </Card>
      <AddNeverGetDialog open={adding} onClose={() => setAdding(false)} />
    </>
  )
}

function AddNeverGetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const search = useQuery({
    queryKey: ['never-get', 'search', query, i18n.language] as const,
    queryFn: async () => (await searchMedia(query, getTmdbLanguage(i18n.language))).results,
    enabled: open && query.trim().length >= 2,
    staleTime: 60_000,
  })
  const add = useMutation({
    mutationFn: (item: MediaSearchItem) =>
      addNeverGet({ mediaKey: buildTmdbMediaKey(item.kind, item.id), title: item.title, note: note.trim() || null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: neverGetKey })
      setQuery('')
      setNote('')
      onClose()
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('requestActionFailed')),
  })
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('rulesNeverGetAddTitle')}</DialogTitle>
          <DialogDescription>{t('rulesNeverGetHint')}</DialogDescription>
        </DialogHeader>
        <Input
          aria-label={t('rulesNeverGetSearch')}
          placeholder={t('rulesNeverGetSearch')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Input
          aria-label={t('rulesNeverGetNote')}
          placeholder={t('rulesNeverGetNote')}
          value={note}
          maxLength={200}
          onChange={(event) => setNote(event.target.value)}
        />
        <ul className="max-h-72 overflow-y-auto">
          {(search.data ?? []).slice(0, 8).map((item) => (
            <li key={`${item.kind}:${item.id}`}>
              <button
                type="button"
                disabled={add.isPending}
                onClick={() => add.mutate(item)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-glass"
              >
                {item.posterUrl ? (
                  <img src={item.posterUrl} alt="" className="h-12 w-8 rounded object-cover" />
                ) : (
                  <span className="h-12 w-8 rounded bg-glass" />
                )}
                <span className="min-w-0">
                  <b className="block truncate font-semibold text-[14px]">{item.title}</b>
                  <small className="text-[12px] text-ink-3">
                    {[item.kind === 'movie' ? t('movie') : t('tv'), item.releaseYear].filter(Boolean).join(' · ')}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

import { readBoundedBody } from '@server/kernel/bounded-body'
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceConflictError } from '@server/kernel/errors'
import type { SubtitleSourceCredentials, SubtitleSourceRecord } from '@server/modules/metadata'
import { assertProFeature, isPro, type QueuedBackgroundTask, queueBackgroundTask } from '@server/modules/platform'
import type {
  SubtitleCoverage,
  SubtitleMissingItem,
  SubtitlePreferences,
  SubtitlePreferencesPatch,
  SubtitleSource,
  SubtitleSourcePatch,
} from '@shared/types/library'
import { SUBTITLE_SOURCE_IDS, type SubtitleSourceId } from '@shared/types/metadata'
import {
  applySyncFit,
  type Cue,
  decodeSubtitleBytes,
  FETCHED_SUBTITLE_STORAGE_ID,
  fetchedSubtitleLabel,
  fitSubtitleTimings,
  formatSrt,
  isChineseSubtitle,
  MAX_STORED_SUBTITLE_BYTES,
  nextSubtitleSearch,
  parseCues,
  rankChineseCandidates,
  rankEnglishCandidates,
  releaseCarriesChinese,
  releaseSimilarity,
  subtitleFormatOf,
} from '../domain/subtitle-search'
import { canConvertToWebVtt } from '../domain/subtitles'
import {
  type FetchedSubtitleRecord,
  type SubtitleCandidate,
  type SubtitleQuery,
  SubtitleQuotaError,
  type SubtitleSearchState,
  type SubtitleSearchTarget,
  type SubtitleTranslationConfig,
} from '../ports'
import type { LibraryDeps } from './deps'
import { storedFilePlayback } from './library-files'
import { imageUrl } from './title-cards'

const DAY_MS = 24 * 60 * 60 * 1000
const SEARCH_BATCH = 4
const TRANSLATIONS_PER_RUN = 1
const LINK_BATCH = 50
const MISSING_SAMPLE = 8
const SAME_RELEASE = 80

export const DEFAULT_SUBTITLE_PREFERENCES: SubtitlePreferences = {
  primaryLanguage: 'zh-Hans',
  fallbackLanguage: 'zh-Hant',
  extraLanguage: 'en',
  preferBilingual: true,
  embeddedCounts: true,
  retryInterval: 'daily',
  retryDays: 30,
  autoSync: true,
  translation: { enabled: false, baseUrl: null, model: 'gpt-4o-mini', keyHint: null },
}

export async function getSubtitlePreferences(deps: LibraryDeps): Promise<SubtitlePreferences> {
  return (await deps.siteSettings.get('subtitle_preferences')) ?? structuredClone(DEFAULT_SUBTITLE_PREFERENCES)
}

export async function updateSubtitlePreferences(
  deps: LibraryDeps,
  patch: SubtitlePreferencesPatch,
  now = Date.now(),
): Promise<SubtitlePreferences> {
  const current = await getSubtitlePreferences(deps)
  const { translation: translationPatch, ...rest } = patch
  const next: SubtitlePreferences = { ...current, ...rest, translation: { ...current.translation } }
  let apiKey: string | null | undefined
  if (next.fallbackLanguage === next.primaryLanguage) next.fallbackLanguage = null
  if (translationPatch) {
    if (translationPatch.baseUrl !== undefined) next.translation.baseUrl = translationPatch.baseUrl?.trim() || null
    if (translationPatch.model !== undefined)
      next.translation.model = translationPatch.model.trim() || current.translation.model
    if (translationPatch.apiKey !== undefined) {
      apiKey = translationPatch.apiKey.trim() || null
      next.translation.keyHint = apiKey ? apiKey.slice(-4) : null
    }
    if (translationPatch.enabled !== undefined) next.translation.enabled = translationPatch.enabled
  }
  if (next.translation.enabled && !current.translation.enabled)
    await assertProFeature(deps, 'machineTranslatedSubtitles')
  if (next.translation.enabled && (!next.translation.baseUrl || !next.translation.keyHint)) {
    throw new ResourceConflictError('Machine translation needs the API address and key before it can be turned on.')
  }
  if (apiKey) await deps.siteSettings.set('subtitle_translation_key', apiKey, now)
  else if (apiKey === null) await deps.siteSettings.delete(['subtitle_translation_key'], now)
  await deps.siteSettings.set('subtitle_preferences', next, now)
  return next
}

export async function listSubtitleSources(deps: LibraryDeps, now = Date.now()): Promise<SubtitleSource[]> {
  const [records, counts] = await Promise.all([
    deps.subtitleSettingsRepo.listSources(),
    deps.fetchedSubtitlesRepo.countSince(now - 7 * DAY_MS),
  ])
  const byId = new Map(records.map((record) => [record.id, record]))
  return SUBTITLE_SOURCE_IDS.map((id) => toSource(id, byId.get(id), counts[id] ?? 0, now))
}

function toSource(
  id: SubtitleSourceId,
  record: SubtitleSourceRecord | undefined,
  foundThisWeek: number,
  now: number,
): SubtitleSource {
  const quotaOver = record?.status === 'quota' && record.resetAt !== null && Date.parse(record.resetAt) <= now
  return {
    id,
    enabled: record?.enabled ?? false,
    configured: Boolean(record?.credentials),
    username: record?.credentials?.username || null,
    status: quotaOver ? 'ok' : (record?.status ?? null),
    message: quotaOver ? null : (record?.message ?? null),
    resetAt: quotaOver ? null : (record?.resetAt ?? null),
    foundThisWeek,
  }
}

export async function updateSubtitleSource(
  deps: LibraryDeps,
  id: SubtitleSourceId,
  patch: SubtitleSourcePatch,
): Promise<SubtitleSource> {
  const current = (await deps.subtitleSettingsRepo.listSources()).find((record) => record.id === id)
  const stored = current?.credentials ?? null
  const changed = patch.apiKey !== undefined || patch.username !== undefined || patch.password !== undefined
  const credentials: SubtitleSourceCredentials | null = changed
    ? {
        apiKey: patch.apiKey?.trim() ?? stored?.apiKey ?? '',
        ...(id === 'opensubtitles'
          ? {
              username: patch.username?.trim() ?? stored?.username ?? '',
              password: patch.password ?? stored?.password ?? '',
            }
          : {}),
      }
    : stored
  const complete = Boolean(
    credentials?.apiKey && (id !== 'opensubtitles' || (credentials.username && credentials.password)),
  )
  const enabled = patch.enabled ?? current?.enabled ?? false
  if (enabled && !complete) {
    throw new ResourceConflictError(
      id === 'opensubtitles'
        ? 'OpenSubtitles needs an API key, a username and a password before it can be turned on.'
        : 'assrt.net needs an API token before it can be turned on.',
    )
  }
  let verification: Pick<SubtitleSourceRecord, 'status' | 'message' | 'resetAt'> | null = null
  if (changed && complete && credentials) {
    try {
      await deps.subtitleProviders[id].verify(credentials)
    } catch (error) {
      if (!(error instanceof SubtitleQuotaError)) throw error
      verification = { status: 'quota', message: error.message, resetAt: error.resetAt }
    }
  }
  const record: SubtitleSourceRecord = {
    id,
    enabled,
    credentials: credentials?.apiKey ? credentials : null,
    status: verification?.status ?? (changed ? null : (current?.status ?? null)),
    message: verification?.message ?? (changed ? null : (current?.message ?? null)),
    resetAt: verification?.resetAt ?? (changed ? null : (current?.resetAt ?? null)),
  }
  await deps.subtitleSettingsRepo.saveSource(record)
  const counts = await deps.fetchedSubtitlesRepo.countSince(Date.now() - 7 * DAY_MS)
  return toSource(id, record, counts[id] ?? 0, Date.now())
}

export async function getSubtitleCoverage(deps: LibraryDeps, now = Date.now()): Promise<SubtitleCoverage> {
  const [counts, missing] = await Promise.all([
    deps.fetchedSubtitlesRepo.coverage(),
    listMissingSubtitles(deps, { page: 1, pageSize: MISSING_SAMPLE }, now),
  ])
  return {
    total: counts.total,
    withChinese: counts.withChinese,
    external: counts.external,
    embedded: counts.embedded,
    missing: missing.total,
    missingSample: missing.items,
  }
}

export async function listMissingSubtitles(
  deps: LibraryDeps,
  page: { page: number; pageSize: number },
  now = Date.now(),
): Promise<{ items: SubtitleMissingItem[]; total: number }> {
  const result = await deps.fetchedSubtitlesRepo.listMissing(page)
  return {
    total: result.total,
    items: result.items.map(({ searched, nextSearchAt, posterPath, ...item }) => ({
      ...item,
      posterUrl: imageUrl(posterPath, 'w92'),
      nextSearchAt: searched
        ? nextSearchAt === null
          ? null
          : new Date(nextSearchAt).toISOString()
        : new Date(now).toISOString(),
    })),
  }
}

export async function searchMissingSubtitlesAgain(deps: LibraryDeps, now = Date.now()): Promise<QueuedBackgroundTask> {
  const sources = await enabledSources(deps, now)
  if (sources.length === 0) throw new ResourceConflictError('Turn on a subtitle source before looking for subtitles.')
  await deps.fetchedSubtitlesRepo.requeueMissing(now)
  return queueBackgroundTask(deps, 'search-subtitles', now)
}

interface EnabledSource {
  id: SubtitleSourceId
  credentials: SubtitleSourceCredentials
}

interface RunContext {
  deps: LibraryDeps
  secret: string
  now: number
  preferences: SubtitlePreferences
  sources: EnabledSource[]
  resting: Set<SubtitleSourceId>
  translation: SubtitleTranslationConfig | null
  translationsLeft: number
}

export async function searchSubtitles(
  deps: LibraryDeps,
  secret: string,
  now = Date.now(),
): Promise<{ searched: number; linked: number }> {
  const linked = await linkFetchedSubtitles(deps)
  const sources = await enabledSources(deps, now)
  if (sources.length === 0) return { searched: 0, linked }
  const preferences = await getSubtitlePreferences(deps)
  const translation = (await isPro(deps)) ? await translationConfig(deps, preferences) : null
  const targets = await deps.fetchedSubtitlesRepo.listDue(now, SEARCH_BATCH)
  const context: RunContext = {
    deps,
    secret,
    now,
    preferences,
    sources,
    resting: new Set(),
    translation,
    translationsLeft: TRANSLATIONS_PER_RUN,
  }
  for (const target of targets) {
    try {
      await searchVideo(context, target)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'subtitles.search.failed',
          mediaFileId: target.file.id,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      await saveMissing(context, target)
    }
  }
  return { searched: targets.length, linked: linked + (targets.length ? await linkFetchedSubtitles(deps) : 0) }
}

function linkFetchedSubtitles(deps: LibraryDeps): Promise<number> {
  return deps.fetchedSubtitlesRepo.linkToCatalogue(
    (record) => fetchedSubtitleLabel(record.language, record.bilingual, record.origin === 'machine'),
    LINK_BATCH,
  )
}

async function enabledSources(deps: LibraryDeps, now: number): Promise<EnabledSource[]> {
  const records = await deps.subtitleSettingsRepo.listSources()
  const sources: EnabledSource[] = []
  for (const record of records) {
    if (!record.enabled || !record.credentials) continue
    if (record.status === 'quota' && record.resetAt && Date.parse(record.resetAt) > now) continue
    sources.push({ id: record.id, credentials: record.credentials })
  }
  return sources.sort((a, b) => SUBTITLE_SOURCE_IDS.indexOf(a.id) - SUBTITLE_SOURCE_IDS.indexOf(b.id))
}

async function translationConfig(
  deps: LibraryDeps,
  preferences: SubtitlePreferences,
): Promise<SubtitleTranslationConfig | null> {
  const { enabled, baseUrl, model } = preferences.translation
  if (!enabled || !baseUrl) return null
  const apiKey = await deps.siteSettings.get('subtitle_translation_key')
  return apiKey ? { baseUrl, model, apiKey } : null
}

async function searchVideo(context: RunContext, target: SubtitleSearchTarget): Promise<void> {
  const { deps, preferences } = context
  const { file } = target
  const stored = (await deps.subtitlesRepo.listForFile(file.id)).filter(
    (subtitle) => subtitle.storageId !== FETCHED_SUBTITLE_STORAGE_ID,
  )
  if (stored.some((subtitle) => isChineseSubtitle(subtitle.language, subtitle.displayTitle))) {
    return saveFound(context, target, 'stored')
  }
  if (preferences.embeddedCounts && releaseCarriesChinese(file.fileName)) {
    return saveFound(context, target, 'embedded')
  }
  const fetched = await deps.fetchedSubtitlesRepo.listForFile(file.id)
  const wanted = [preferences.primaryLanguage, preferences.fallbackLanguage]
  if (fetched.some((subtitle) => subtitle.origin !== 'machine' && wanted.includes(subtitle.language as never))) {
    return saveFound(context, target, 'fetched')
  }

  const candidates = await searchSources(context, toQuery(target))
  const known = new Set(fetched.map((subtitle) => `${subtitle.origin}:${subtitle.sourceRef}`))
  const fresh = candidates.filter((candidate) => !known.has(`${candidate.source}:${candidate.ref}`))

  let english = await englishSubtitle(context, target, fetched, fresh)

  const reference = await timingReference(context, target, stored, english)
  for (const candidate of rankChineseCandidates(fresh, preferences, file.fileName).slice(0, 2)) {
    const subtitle = await downloadCandidate(context, candidate)
    if (!subtitle) continue
    const record = fitted(context, target, subtitle, reference, candidate)
    await deps.fetchedSubtitlesRepo.add(record)
    await deps.fetchedSubtitlesRepo.remove(fetched.filter((item) => item.origin === 'machine').map((item) => item.id))
    return saveFound(context, target, 'fetched')
  }

  if (context.translation && context.translationsLeft > 0 && !fetched.some((item) => item.origin === 'machine')) {
    english ??= await storedEnglish(context, stored)
    if (english) {
      context.translationsLeft--
      await deps.fetchedSubtitlesRepo.add(await translate(context, target, english))
    }
  }
  await saveMissing(context, target)
}

function toQuery(target: SubtitleSearchTarget): SubtitleQuery {
  const { file } = target
  return {
    kind: file.mediaType === 'movie' ? 'movie' : 'episode',
    tmdbId: file.tmdbId,
    imdbId: file.imdbId,
    title: target.title,
    originalTitle: target.originalTitle,
    year: target.year,
    seasonNumber: file.seasonNumber,
    episodeNumber: file.episodeNumber,
    fileName: file.fileName,
  }
}

async function searchSources(context: RunContext, query: SubtitleQuery): Promise<SubtitleCandidate[]> {
  const found: SubtitleCandidate[] = []
  for (const source of context.sources) {
    if (context.resting.has(source.id)) continue
    const candidates = await askSource(context, source.id, () =>
      context.deps.subtitleProviders[source.id].search(source.credentials, query),
    )
    if (candidates) found.push(...candidates)
  }
  return found
}

async function askSource<T>(context: RunContext, id: SubtitleSourceId, run: () => Promise<T>): Promise<T | null> {
  try {
    const result = await run()
    await context.deps.subtitleSettingsRepo.setSourceStatus(id, { status: 'ok', message: null, resetAt: null })
    return result
  } catch (error) {
    context.resting.add(id)
    const quota = error instanceof SubtitleQuotaError
    await context.deps.subtitleSettingsRepo.setSourceStatus(id, {
      status: quota ? 'quota' : 'error',
      message: error instanceof Error ? error.message : String(error),
      resetAt: quota ? (error.resetAt ?? new Date(context.now + 60 * 60 * 1000).toISOString()) : null,
    })
    return null
  }
}

interface DownloadedSubtitle {
  candidate: SubtitleCandidate
  format: FetchedSubtitleRecord['format']
  content: string
  cues: Cue[]
}

async function downloadCandidate(
  context: RunContext,
  candidate: SubtitleCandidate,
): Promise<DownloadedSubtitle | null> {
  const source = context.sources.find((item) => item.id === candidate.source)
  if (!source || context.resting.has(source.id)) return null
  const file = await askSource(context, source.id, () =>
    context.deps.subtitleProviders[source.id].download(source.credentials, candidate),
  )
  const format = file ? subtitleFormatOf(file.fileName) : null
  if (!file || !format) return null
  const content = decodeSubtitleBytes(file.bytes)
  const cues = parseCues(content, format)
  return cues.length ? { candidate, format, content, cues } : null
}

async function englishSubtitle(
  context: RunContext,
  target: SubtitleSearchTarget,
  fetched: ReadonlyArray<Omit<FetchedSubtitleRecord, 'content'>>,
  candidates: readonly SubtitleCandidate[],
): Promise<{ cues: Cue[]; releaseName: string | null } | null> {
  const existing = fetched.find((subtitle) => subtitle.language === 'en' && subtitle.origin !== 'machine')
  if (existing) {
    const record = await context.deps.fetchedSubtitlesRepo.get(existing.id)
    return record ? { cues: parseCues(record.content, record.format), releaseName: record.releaseName } : null
  }
  if (!context.preferences.extraLanguage && !context.translation) return null
  for (const candidate of rankEnglishCandidates(candidates, target.file.fileName).slice(0, 1)) {
    const subtitle = await downloadCandidate(context, candidate)
    if (!subtitle) continue
    await context.deps.fetchedSubtitlesRepo.add(fitted(context, target, subtitle, null, candidate))
    return { cues: subtitle.cues, releaseName: candidate.releaseName }
  }
  return null
}

async function storedEnglish(
  context: RunContext,
  stored: Awaited<ReturnType<LibraryDeps['subtitlesRepo']['listForFile']>>,
): Promise<{ cues: Cue[]; releaseName: string | null } | null> {
  const english = stored.find((subtitle) => subtitle.language === 'eng' && canConvertToWebVtt(subtitle.codec))
  if (!english) return null
  const cues = await readStoredCues(context, english)
  return cues?.length ? { cues, releaseName: null } : null
}

async function timingReference(
  context: RunContext,
  target: SubtitleSearchTarget,
  stored: Awaited<ReturnType<LibraryDeps['subtitlesRepo']['listForFile']>>,
  english: { cues: Cue[]; releaseName: string | null } | null,
): Promise<Cue[] | null> {
  if (!context.preferences.autoSync) return null
  const released = stored.find((subtitle) => canConvertToWebVtt(subtitle.codec))
  if (released) {
    const cues = await readStoredCues(context, released)
    if (cues?.length) return cues
  }
  if (english && releaseSimilarity(english.releaseName, target.file.fileName) >= SAME_RELEASE) return english.cues
  return null
}

async function readStoredCues(
  context: RunContext,
  subtitle: { storageId: string; remoteId: string; codec: string },
): Promise<Cue[] | null> {
  try {
    const access = await storedFilePlayback(context.deps, context.secret, subtitle.storageId, subtitle.remoteId)
    const response = await context.deps.storedFileProxy.fetch(
      access.kind === 'redirect' ? { url: access.location, headers: {} } : access.request,
      { method: 'GET' },
    )
    if (!response.ok) return null
    return parseCues(
      decodeSubtitleBytes(await readBoundedBody(response, MAX_STORED_SUBTITLE_BYTES)),
      subtitle.codec.toLowerCase(),
    )
  } catch {
    return null
  }
}

function fitted(
  context: RunContext,
  target: SubtitleSearchTarget,
  subtitle: DownloadedSubtitle,
  reference: Cue[] | null,
  candidate: SubtitleCandidate,
): FetchedSubtitleRecord {
  const timedForRelease =
    candidate.exactMatch || releaseSimilarity(candidate.releaseName, target.file.fileName) >= SAME_RELEASE
  const fit =
    context.preferences.autoSync && !timedForRelease
      ? fitSubtitleTimings(subtitle.cues, reference, target.runtimeMs)
      : null
  return {
    id: generateUuidV7(),
    mediaFileId: target.file.id,
    language: candidate.language,
    bilingual: candidate.bilingual,
    origin: candidate.source,
    sourceRef: candidate.ref,
    releaseName: candidate.releaseName,
    format: subtitle.format,
    content: fit ? applySyncFit(subtitle.content, subtitle.format, fit) : subtitle.content,
    syncScale: fit?.scale ?? null,
    syncOffsetMs: fit?.offsetMs ?? null,
    createdAt: context.now,
  }
}

async function translate(
  context: RunContext,
  target: SubtitleSearchTarget,
  english: { cues: Cue[]; releaseName: string | null },
): Promise<FetchedSubtitleRecord> {
  const config = context.translation as SubtitleTranslationConfig
  const language = context.preferences.primaryLanguage
  const lines = await context.deps.subtitleTranslator.translate(
    config,
    english.cues.map((cue) => cue.text),
    language,
  )
  return {
    id: generateUuidV7(),
    mediaFileId: target.file.id,
    language,
    bilingual: false,
    origin: 'machine',
    sourceRef: null,
    releaseName: english.releaseName,
    format: 'srt',
    content: formatSrt(english.cues.map((cue, index) => ({ ...cue, text: lines[index] || cue.text }))),
    syncScale: null,
    syncOffsetMs: null,
    createdAt: context.now,
  }
}

async function saveFound(
  context: RunContext,
  target: SubtitleSearchTarget,
  foundIn: SubtitleSearchState['foundIn'],
): Promise<void> {
  await context.deps.fetchedSubtitlesRepo.saveSearch({
    mediaFileId: target.file.id,
    status: 'found',
    foundIn,
    attempts: (target.state?.attempts ?? 0) + 1,
    firstSearchedAt: target.state?.firstSearchedAt ?? context.now,
    lastSearchedAt: context.now,
    nextSearchAt: null,
  })
}

async function saveMissing(context: RunContext, target: SubtitleSearchTarget): Promise<void> {
  const firstSearchedAt = target.state?.firstSearchedAt ?? context.now
  await context.deps.fetchedSubtitlesRepo.saveSearch({
    mediaFileId: target.file.id,
    status: 'missing',
    foundIn: null,
    attempts: (target.state?.attempts ?? 0) + 1,
    firstSearchedAt,
    lastSearchedAt: context.now,
    nextSearchAt: nextSubtitleSearch(context.preferences, firstSearchedAt, context.now),
  })
}

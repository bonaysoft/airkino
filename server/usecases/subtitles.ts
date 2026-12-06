// Subtitles for the library (IA D10, G23): each indexed film and episode gets a Chinese subtitle
// on its own. A video is searched soon after it is indexed and again at the chosen interval while
// it has none; a found subtitle's timings are fitted to the library's version; without one, an
// English subtitle can be machine translated, marked as such and replaced once a human one turns
// up. Fetched subtitles reach Jellyfin clients as external subtitles and the web player as text
// tracks.

import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import {
  applySyncFit,
  type Cue,
  decodeSubtitleBytes,
  FETCHED_SUBTITLE_STORAGE_ID,
  fetchedSubtitleLabel,
  fitSubtitleTimings,
  formatSrt,
  isChineseSubtitle,
  nextSubtitleSearch,
  parseCues,
  rankChineseCandidates,
  rankEnglishCandidates,
  releaseCarriesChinese,
  releaseSimilarity,
  subtitleFormatOf,
} from '@server/domain/subtitle-search'
import { canConvertToWebVtt } from '@server/domain/subtitles'
import { generateUuidV7 } from '@server/domain/uuidv7'
import { ResourceConflictError } from '@server/kernel/errors'
import {
  SUBTITLE_SOURCE_IDS,
  type SubtitleCoverage,
  type SubtitleMissingItem,
  type SubtitlePreferences,
  type SubtitlePreferencesPatch,
  type SubtitleSource,
  type SubtitleSourceId,
  type SubtitleSourcePatch,
} from '@shared/types'
import type { Deps } from './deps'
import { assertProFeature, isPro } from './editions'
import { imageUrl } from './library-titles'
import { storedFilePlayback } from './media-server'
import {
  type FetchedSubtitleRecord,
  type SubtitleCandidate,
  type SubtitleQuery,
  SubtitleQuotaError,
  type SubtitleSearchState,
  type SubtitleSearchTarget,
  type SubtitleSourceCredentials,
  type SubtitleSourceRecord,
  type SubtitleTranslationConfig,
} from './ports'

const DAY_MS = 24 * 60 * 60 * 1000
/**
 * Videos searched per run of the 30-minute cron. assrt.net allows 20 calls a minute and a video
 * takes up to four (two searches, the details, the file).
 */
const SEARCH_BATCH = 4
/** Machine translations per run: a film is a few dozen calls to the translation API. */
const TRANSLATIONS_PER_RUN = 1
const LINK_BATCH = 50
const MISSING_SAMPLE = 8
/** A release-timed reference shares at least this much of the library file's release name. */
const SAME_RELEASE = 80

// ─── Preferences and sources ────────────────────────────────────────────────

/** Chinese first: Simplified, then Traditional, plus English; bilingual first; retried daily for 30 days. */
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

export async function getSubtitlePreferences(deps: Deps): Promise<SubtitlePreferences> {
  return (await deps.siteSettings.get('subtitle_preferences')) ?? structuredClone(DEFAULT_SUBTITLE_PREFERENCES)
}

export async function updateSubtitlePreferences(
  deps: Deps,
  patch: SubtitlePreferencesPatch,
  now = Date.now(),
): Promise<SubtitlePreferences> {
  const current = await getSubtitlePreferences(deps)
  const { translation: translationPatch, ...rest } = patch
  const next: SubtitlePreferences = { ...current, ...rest, translation: { ...current.translation } }
  /** The new key; null clears the stored one, undefined keeps it. */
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
  // Machine translation is Pro (ADR 0010): turning it on needs Pro; turning it off never does.
  if (next.translation.enabled && !current.translation.enabled)
    await assertProFeature(deps, 'machineTranslatedSubtitles')
  // The hint is kept with the key, so it tells whether a key is stored.
  if (next.translation.enabled && (!next.translation.baseUrl || !next.translation.keyHint)) {
    throw new ResourceConflictError('Machine translation needs the API address and key before it can be turned on.')
  }
  if (apiKey) await deps.siteSettings.set('subtitle_translation_key', apiKey, now)
  else if (apiKey === null) await deps.siteSettings.delete(['subtitle_translation_key'], now)
  await deps.siteSettings.set('subtitle_preferences', next, now)
  return next
}

export async function listSubtitleSources(deps: Deps, now = Date.now()): Promise<SubtitleSource[]> {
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
  // A quota that has come back reads as working again.
  const quotaOver = record?.status === 'quota' && record.resetAt !== null && Date.parse(record.resetAt) <= now
  return {
    id,
    enabled: record?.enabled ?? false,
    configured: Boolean(record?.credentialsEncrypted),
    username: record?.username ?? null,
    status: quotaOver ? 'ok' : (record?.status ?? null),
    message: quotaOver ? null : (record?.message ?? null),
    resetAt: quotaOver ? null : (record?.resetAt ?? null),
    foundThisWeek,
  }
}

export async function updateSubtitleSource(
  deps: Deps,
  secret: string,
  id: SubtitleSourceId,
  patch: SubtitleSourcePatch,
): Promise<SubtitleSource> {
  const current = (await deps.subtitleSettingsRepo.listSources()).find((record) => record.id === id)
  const stored = current?.credentialsEncrypted
    ? ((await decryptConnectorPayload(secret, current.credentialsEncrypted)) as SubtitleSourceCredentials)
    : null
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
  const record: SubtitleSourceRecord = {
    id,
    enabled,
    credentialsEncrypted: credentials?.apiKey ? await encryptConnectorPayload(secret, credentials) : null,
    username: credentials?.username || null,
    // New credentials get a fresh start.
    status: changed ? null : (current?.status ?? null),
    message: changed ? null : (current?.message ?? null),
    resetAt: changed ? null : (current?.resetAt ?? null),
  }
  await deps.subtitleSettingsRepo.saveSource(record)
  const counts = await deps.fetchedSubtitlesRepo.countSince(Date.now() - 7 * DAY_MS)
  return toSource(id, record, counts[id] ?? 0, Date.now())
}

// ─── Coverage ───────────────────────────────────────────────────────────────

export async function getSubtitleCoverage(deps: Deps, now = Date.now()): Promise<SubtitleCoverage> {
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
  deps: Deps,
  page: { page: number; pageSize: number },
  now = Date.now(),
): Promise<{ items: SubtitleMissingItem[]; total: number }> {
  const result = await deps.fetchedSubtitlesRepo.listMissing(page)
  return {
    total: result.total,
    items: result.items.map(({ searched, nextSearchAt, posterPath, ...item }) => ({
      ...item,
      posterUrl: imageUrl(posterPath, 'w92'),
      // A video not searched yet is searched on the next run.
      nextSearchAt: searched
        ? nextSearchAt === null
          ? null
          : new Date(nextSearchAt).toISOString()
        : new Date(now).toISOString(),
    })),
  }
}

/** Looks again, on the next runs, for every video still without a Chinese subtitle. */
export async function searchMissingSubtitlesAgain(deps: Deps, now = Date.now()): Promise<{ queued: number }> {
  return { queued: await deps.fetchedSubtitlesRepo.requeueMissing(now) }
}

// ─── The search ─────────────────────────────────────────────────────────────

interface EnabledSource {
  id: SubtitleSourceId
  credentials: SubtitleSourceCredentials
}

interface RunContext {
  deps: Deps
  secret: string
  now: number
  preferences: SubtitlePreferences
  sources: EnabledSource[]
  /** Sources out of quota or failing during this run are not asked again in it. */
  resting: Set<SubtitleSourceId>
  translation: SubtitleTranslationConfig | null
  translationsLeft: number
}

/**
 * One run of the subtitle search (the 30-minute cron): links fetched subtitles into the built-in
 * catalog, then searches the videos never searched yet and those whose next search is due.
 */
export async function searchSubtitles(
  deps: Deps,
  secret: string,
  now = Date.now(),
): Promise<{ searched: number; linked: number }> {
  const linked = await linkFetchedSubtitles(deps)
  const preferences = await getSubtitlePreferences(deps)
  const sources = await enabledSources(deps, secret, now)
  // Machine translation runs only on Pro, even when it was turned on before the licence ended.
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
  // What this run fetched shows in players now rather than on the next run.
  return { searched: targets.length, linked: linked + (targets.length ? await linkFetchedSubtitles(deps) : 0) }
}

function linkFetchedSubtitles(deps: Deps): Promise<number> {
  return deps.fetchedSubtitlesRepo.linkToCatalogue(
    (record) => fetchedSubtitleLabel(record.language, record.bilingual, record.origin === 'machine'),
    LINK_BATCH,
  )
}

async function enabledSources(deps: Deps, secret: string, now: number): Promise<EnabledSource[]> {
  const records = await deps.subtitleSettingsRepo.listSources()
  const sources: EnabledSource[] = []
  for (const record of records) {
    if (!record.enabled || !record.credentialsEncrypted) continue
    if (record.status === 'quota' && record.resetAt && Date.parse(record.resetAt) > now) continue
    sources.push({
      id: record.id,
      credentials: (await decryptConnectorPayload(secret, record.credentialsEncrypted)) as SubtitleSourceCredentials,
    })
  }
  // assrt.net first: its subtitles are mostly Chinese, and its calls cost no daily quota.
  return sources.sort((a, b) => SUBTITLE_SOURCE_IDS.indexOf(a.id) - SUBTITLE_SOURCE_IDS.indexOf(b.id))
}

async function translationConfig(
  deps: Deps,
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
  const stored = (await deps.subtitlesRepo.listForVideo(file.storageId, file.objectKey)).filter(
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

  // English: wanted on its own, as the timing reference, and as the source of a translation.
  let english = await englishSubtitle(context, target, fetched, fresh)

  const reference = await timingReference(context, target, stored, english)
  for (const candidate of rankChineseCandidates(fresh, preferences, file.fileName).slice(0, 2)) {
    const subtitle = await downloadCandidate(context, candidate)
    if (!subtitle) continue
    const record = fitted(context, target, subtitle, reference, candidate)
    await deps.fetchedSubtitlesRepo.add(record)
    // A human subtitle replaces the machine translation.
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

/** Calls a source, recording how it went; null when it is out of quota or failed. */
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
      // Without a time from the site, a used-up quota is tried again in an hour.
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

/** The English subtitle the video has, fetching the best one when it has none. */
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
  // Fetched only when it is wanted, or needed for a translation.
  if (!context.preferences.extraLanguage && !context.translation) return null
  for (const candidate of rankEnglishCandidates(candidates, target.file.fileName).slice(0, 1)) {
    const subtitle = await downloadCandidate(context, candidate)
    if (!subtitle) continue
    await context.deps.fetchedSubtitlesRepo.add(fitted(context, target, subtitle, null, candidate))
    return { cues: subtitle.cues, releaseName: candidate.releaseName }
  }
  return null
}

/** An English subtitle stored with the release, for translation. */
async function storedEnglish(
  context: RunContext,
  stored: Awaited<ReturnType<Deps['subtitlesRepo']['listForVideo']>>,
): Promise<{ cues: Cue[]; releaseName: string | null } | null> {
  const english = stored.find((subtitle) => subtitle.language === 'eng' && canConvertToWebVtt(subtitle.codec))
  if (!english) return null
  const cues = await readStoredCues(context, english)
  return cues?.length ? { cues, releaseName: null } : null
}

/**
 * Timings known to fit the library's version: a subtitle stored with the release, or an English
 * one timed for the same release.
 */
async function timingReference(
  context: RunContext,
  target: SubtitleSearchTarget,
  stored: Awaited<ReturnType<Deps['subtitlesRepo']['listForVideo']>>,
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
    return parseCues(decodeSubtitleBytes(new Uint8Array(await response.arrayBuffer())), subtitle.codec.toLowerCase())
  } catch {
    return null
  }
}

/** The record to store, its timings fitted to the video when that is turned on. */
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

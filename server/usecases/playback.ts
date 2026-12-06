// Playing on the web: where a person is in a film or episode, and what they finished. The
// position and watched mark are the built-in Jellyfin server's play state, so the web player,
// Infuse and every Jellyfin client share them (IA G4, G20). Subtitles stored next to a video come
// from the same server's catalogue, as WebVTT for the browser, with the ones Airkino fetched.

import { planProgress, seriesUpNext, TICKS_PER_SECOND } from '@server/domain/play-state'
import { FETCHED_SUBTITLE_STORAGE_ID, fetchedSubtitleLabel } from '@server/domain/subtitle-search'
import { canConvertToWebVtt, toWebVtt } from '@server/domain/subtitles'
import { ResourceNotFoundError } from '@server/kernel/errors'
import type {
  ExternalSubtitle,
  PlaybackReport,
  PlaybackSegment,
  PlaybackState,
  PlayerPreferences,
  SeriesPlayback,
} from '@shared/types'
import type { Deps } from './deps'
import { syncWatchedFromPlayback } from './library'
import { storedFilePlayback } from './media-server'
import type { MediaSegment, PlayTitle } from './ports'

const NOT_TRACKED: PlaybackState = {
  positionSeconds: 0,
  durationSeconds: null,
  played: false,
  tracked: false,
  intro: null,
  credits: null,
}

/** A person's place in a film or episode, with its opening and credits markers. */
export async function getPlayback(deps: Deps, userId: string, title: PlayTitle): Promise<PlaybackState> {
  const item = await deps.playStateRepo.findItem(title)
  if (!item) return NOT_TRACKED
  const [[state], segments] = await Promise.all([
    deps.playStateRepo.listStates(userId, [item.id]),
    deps.mediaSegments.forItem(item.id).catch(() => [] as MediaSegment[]),
  ])
  return {
    positionSeconds: state ? state.positionTicks / TICKS_PER_SECOND : 0,
    durationSeconds: item.runtimeTicks ? item.runtimeTicks / TICKS_PER_SECOND : null,
    played: state?.isPlayed ?? false,
    tracked: true,
    intro: segmentOf(segments, 'intro'),
    credits: segmentOf(segments, 'credits'),
  }
}

/** A person's place in every episode of a series they started or watched, and the one to go on with. */
export async function getSeriesPlayback(deps: Deps, userId: string, tmdbId: number): Promise<SeriesPlayback> {
  const catalogue = await deps.playStateRepo.listSeriesEpisodes(tmdbId)
  if (catalogue.length === 0) return { episodes: [], upNext: null }
  const states = new Map(
    (
      await deps.playStateRepo.listStates(
        userId,
        catalogue.map((episode) => episode.id),
      )
    ).map((state) => [state.itemId, state]),
  )
  const rows = catalogue.map((episode) => ({ ...episode, state: states.get(episode.id) ?? null }))
  return {
    episodes: rows
      .filter((row) => row.state && (row.state.isPlayed || row.state.positionTicks > 0))
      .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)
      .map((row) => ({
        seasonNumber: row.seasonNumber,
        episodeNumber: row.episodeNumber,
        positionSeconds: (row.state?.positionTicks ?? 0) / TICKS_PER_SECOND,
        durationSeconds: row.runtimeTicks ? row.runtimeTicks / TICKS_PER_SECOND : null,
        played: row.state?.isPlayed ?? false,
      })),
    upNext: seriesUpNext(rows),
  }
}

/**
 * Records where the web player is. Past nine tenths a title counts as watched, as in Jellyfin;
 * the library's watched mark follows then. A title the media server does not catalogue yet (one
 * still downloading) keeps no progress.
 */
export async function reportPlayback(
  deps: Deps,
  userId: string,
  title: PlayTitle,
  report: PlaybackReport,
): Promise<{ tracked: boolean; played: boolean }> {
  const item = await deps.playStateRepo.findItem(title)
  if (!item) return { tracked: false, played: false }
  const [existing] = await deps.playStateRepo.listStates(userId, [item.id])
  const measured = report.durationSeconds && report.durationSeconds > 0 ? report.durationSeconds : 0
  const next = planProgress(existing ?? null, {
    positionTicks: Math.round(report.positionSeconds * TICKS_PER_SECOND),
    runtimeTicks: item.runtimeTicks || Math.round(measured * TICKS_PER_SECOND),
    stopped: report.stopped,
  })
  const now = new Date().toISOString()
  await deps.playStateRepo.saveStates(userId, [{ itemId: item.id, ...next, lastPlayedAt: now, updatedAt: now }])
  if (next.isPlayed && !existing?.isPlayed) await syncWatchedFromPlayback(deps, userId)
  return { tracked: true, played: next.isPlayed }
}

function segmentOf(segments: readonly MediaSegment[], type: MediaSegment['type']): PlaybackSegment | null {
  const segment = segments.find((candidate) => candidate.type === type)
  if (!segment) return null
  return { start: segment.startTicks / TICKS_PER_SECOND, end: segment.endTicks / TICKS_PER_SECOND }
}

// ─── Subtitles ──────────────────────────────────────────────────────────────

/**
 * The subtitles of an indexed file the browser can show: those stored next to it, and those
 * Airkino fetched or translated for it (listed by the media server once it catalogues the file).
 */
export async function listFileSubtitles(
  deps: Deps,
  fileId: string,
  vttLink: (subtitleId: string) => string,
): Promise<ExternalSubtitle[]> {
  const file = await deps.mediaFilesRepo.get(fileId)
  if (!file) throw new ResourceNotFoundError('File not found.')
  const [catalogued, fetched] = await Promise.all([
    deps.subtitlesRepo.listForVideo(file.storageId, file.objectKey),
    deps.fetchedSubtitlesRepo.listForFile(file.id),
  ])
  const listed = new Set(catalogued.map((subtitle) => subtitle.id))
  return [
    ...catalogued
      .filter((subtitle) => canConvertToWebVtt(subtitle.codec))
      .map((subtitle) => ({
        id: subtitle.id,
        language: subtitle.language,
        label: subtitle.displayTitle,
        format: subtitle.codec.toLowerCase(),
        isDefault: subtitle.isDefault,
        isForced: subtitle.isForced,
        links: { vtt: vttLink(subtitle.id) },
      })),
    ...fetched
      .filter((subtitle) => !listed.has(subtitle.id))
      .map((subtitle) => ({
        id: subtitle.id,
        language: subtitle.language === 'en' ? 'eng' : 'chi',
        label: fetchedSubtitleLabel(subtitle.language, subtitle.bilingual, subtitle.origin === 'machine'),
        format: subtitle.format,
        isDefault: false,
        isForced: false,
        links: { vtt: vttLink(subtitle.id) },
      })),
  ]
}

/** A stored subtitle read from its storage and turned into WebVTT. */
export async function readSubtitleAsWebVtt(deps: Deps, credentialsSecret: string, subtitleId: string): Promise<string> {
  const subtitle = await deps.subtitlesRepo.get(subtitleId)
  if (!subtitle || subtitle.storageId === FETCHED_SUBTITLE_STORAGE_ID) {
    // Fetched subtitles keep their text in the database, under their own id.
    const fetched = await deps.fetchedSubtitlesRepo.get(subtitle?.remoteId ?? subtitleId)
    if (!fetched) throw new ResourceNotFoundError('Subtitle not found.')
    return toWebVtt(fetched.content, fetched.format)
  }
  if (!canConvertToWebVtt(subtitle.codec)) throw new ResourceNotFoundError('Subtitle not found.')
  const access = await storedFilePlayback(deps, credentialsSecret, subtitle.storageId, subtitle.remoteId)
  const response = await deps.storedFileProxy.fetch(
    access.kind === 'redirect' ? { url: access.location, headers: {} } : access.request,
    { method: 'GET' },
  )
  if (!response.ok) throw new ResourceNotFoundError('The subtitle is no longer in its storage.')
  return toWebVtt(await response.text(), subtitle.codec)
}

// ─── Player preference ──────────────────────────────────────────────────────

const DEFAULT_PREFERENCES: PlayerPreferences = { defaultPlayer: 'web' }

export async function getPlayerPreferences(deps: Deps, userId: string): Promise<PlayerPreferences> {
  const defaultPlayer = await deps.userSettings.get(userId, 'default_player')
  return defaultPlayer ? { defaultPlayer } : DEFAULT_PREFERENCES
}

export async function setPlayerPreferences(
  deps: Deps,
  userId: string,
  preferences: PlayerPreferences,
): Promise<PlayerPreferences> {
  await deps.userSettings.set(userId, 'default_player', preferences.defaultPlayer, Date.now())
  return preferences
}

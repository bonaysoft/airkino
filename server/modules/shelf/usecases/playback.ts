// Playing on the web: where a person is in a film or episode, and what they finished. The
// position and watched mark are the built-in Jellyfin server's play state, so the web player,
// Infuse and every Jellyfin client share them (IA G4, G20).

import type { MediaSegment } from '@server/modules/library'
import type { PlaybackReport, PlaybackSegment, PlaybackState, SeriesPlayback } from '@shared/types/shelf'
import { planProgress, seriesUpNext, TICKS_PER_SECOND } from '../domain/play-state'
import type { PlayTitle } from '../ports'
import type { ShelfDeps } from './deps'

const NOT_TRACKED: PlaybackState = {
  positionSeconds: 0,
  durationSeconds: null,
  played: false,
  tracked: false,
  intro: null,
  credits: null,
}

/** A person's place in a film or episode, with its opening and credits markers. */
export async function getPlayback(deps: ShelfDeps, userId: string, title: PlayTitle): Promise<PlaybackState> {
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
export async function getSeriesPlayback(deps: ShelfDeps, userId: string, tmdbId: number): Promise<SeriesPlayback> {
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
 * Records where the web player is. Past nine tenths a title counts as watched (Played), as in
 * Jellyfin, which is the watched mark Saved shows. A title the media server does not catalogue yet (one
 * still downloading) keeps no progress.
 */
export async function reportPlayback(
  deps: ShelfDeps,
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
  return { tracked: true, played: next.isPlayed }
}

function segmentOf(segments: readonly MediaSegment[], type: MediaSegment['type']): PlaybackSegment | null {
  const segment = segments.find((candidate) => candidate.type === type)
  if (!segment) return null
  return { start: segment.startTicks / TICKS_PER_SECOND, end: segment.endTicks / TICKS_PER_SECOND }
}

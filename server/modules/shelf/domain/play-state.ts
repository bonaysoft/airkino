export const TICKS_PER_SECOND = 10_000_000

export const PLAYED_SHARE = 0.9

export interface PlayStateRow {
  positionTicks: number
  isPlayed: boolean
  playCount: number
}

export interface ProgressReport {
  positionTicks: number
  runtimeTicks: number
  stopped: boolean
}

export function planProgress(existing: PlayStateRow | null, report: ProgressReport): PlayStateRow {
  const position = Math.max(0, Math.floor(report.positionTicks))
  const reachedEnd = report.runtimeTicks > 0 && position > 0 && position / report.runtimeTicks >= PLAYED_SHARE
  let isPlayed = existing?.isPlayed ?? false
  let playCount = existing?.playCount ?? 0
  let positionTicks = position
  if (reachedEnd) {
    if (!isPlayed || report.stopped) playCount = Math.max(1, playCount + (report.stopped ? 1 : 0))
    isPlayed = true
    if (report.stopped) positionTicks = 0
  }
  return { positionTicks, isPlayed, playCount }
}

export function planMarkPlayed(existing: PlayStateRow | null, played: boolean): PlayStateRow {
  if (played) return { positionTicks: 0, isPlayed: true, playCount: (existing?.playCount ?? 0) + 1 }
  return { positionTicks: 0, isPlayed: false, playCount: existing?.playCount ?? 0 }
}

export const RESUME_MIN_TICKS = 30 * TICKS_PER_SECOND

export function isResumable(state: { positionTicks: number; isPlayed: boolean }, runtimeTicks: number | null): boolean {
  if (state.isPlayed || state.positionTicks < RESUME_MIN_TICKS) return false
  return !runtimeTicks || state.positionTicks < runtimeTicks * PLAYED_SHARE
}

export interface EpisodePlayRow {
  seasonNumber: number
  episodeNumber: number
  state: { positionTicks: number; isPlayed: boolean; updatedAt: string } | null
}

export function seriesUpNext(
  episodes: readonly EpisodePlayRow[],
): { seasonNumber: number; episodeNumber: number } | null {
  let last: EpisodePlayRow | null = null
  for (const episode of episodes) {
    if (!episode.state) continue
    if (!last?.state || episode.state.updatedAt > last.state.updatedAt) last = episode
  }
  if (!last?.state) return null
  if (!last.state.isPlayed && last.state.positionTicks > 0) return numbers(last)
  const after = (episode: EpisodePlayRow) =>
    (episode.seasonNumber === 0) === (last.seasonNumber === 0) &&
    (episode.seasonNumber > last.seasonNumber ||
      (episode.seasonNumber === last.seasonNumber && episode.episodeNumber > last.episodeNumber))
  const next = episodes
    .filter((episode) => after(episode) && !episode.state?.isPlayed)
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)[0]
  return next ? numbers(next) : null
}

function numbers(episode: EpisodePlayRow) {
  return { seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber }
}

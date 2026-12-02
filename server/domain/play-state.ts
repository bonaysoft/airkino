/**
 * Play state rules. A person's position and watched mark live in the built-in Jellyfin server's
 * play state (airfin-core's `jf_user_playback`), so the web player and every Jellyfin client
 * share one copy. These rules match airfin-core's own (`upsertPlaybackProgress`), so a title
 * finished on the web reads the same as one finished in Infuse.
 */

/** Jellyfin counts time in ticks of 100 nanoseconds. */
export const TICKS_PER_SECOND = 10_000_000

/** Past this share of its length a title counts as watched (Jellyfin's and airfin-core's rule). */
export const PLAYED_SHARE = 0.9

export interface PlayStateRow {
  positionTicks: number
  isPlayed: boolean
  playCount: number
}

export interface ProgressReport {
  positionTicks: number
  /** The title's length: the catalogue's runtime, else what the player measured. */
  runtimeTicks: number
  /** The player stopped (closed, or the title ended) rather than reporting along the way. */
  stopped: boolean
}

/** The play state after a progress report. */
export function planProgress(existing: PlayStateRow | null, report: ProgressReport): PlayStateRow {
  const position = Math.max(0, Math.floor(report.positionTicks))
  const reachedEnd = report.runtimeTicks > 0 && position > 0 && position / report.runtimeTicks >= PLAYED_SHARE
  let isPlayed = existing?.isPlayed ?? false
  let playCount = existing?.playCount ?? 0
  let positionTicks = position
  if (reachedEnd) {
    if (!isPlayed || report.stopped) playCount = Math.max(1, playCount + (report.stopped ? 1 : 0))
    isPlayed = true
    // A finished title starts over next time.
    if (report.stopped) positionTicks = 0
  }
  return { positionTicks, isPlayed, playCount }
}

/** The play state after marking a title watched or not, as Jellyfin's played-items call does. */
export function planMarkPlayed(existing: PlayStateRow | null, played: boolean): PlayStateRow {
  if (played) return { positionTicks: 0, isPlayed: true, playCount: (existing?.playCount ?? 0) + 1 }
  return { positionTicks: 0, isPlayed: false, playCount: existing?.playCount ?? 0 }
}

/** A title's watched mark as the play state has it, with when it last changed. */
export interface PlayedMark {
  played: boolean
  updatedAt: string
}

/**
 * A series' watched mark from its play state: the series itself when a client marked it, or
 * every catalogued episode once each is played. Null when nothing was ever played.
 */
export function seriesPlayedMark(
  series: PlayedMark | null,
  episodes: readonly PlayedMark[],
  episodeCount: number,
): PlayedMark | null {
  const latestEpisode = episodes.reduce<string | null>(
    (latest, episode) => (latest === null || episode.updatedAt > latest ? episode.updatedAt : latest),
    null,
  )
  const allEpisodesPlayed = episodeCount > 0 && episodes.filter((episode) => episode.played).length >= episodeCount
  if (allEpisodesPlayed && latestEpisode && (!series || latestEpisode >= series.updatedAt)) {
    return { played: true, updatedAt: latestEpisode }
  }
  return series
}

/**
 * What the library's watched mark needs so it agrees with the play state. The newer of the two
 * wins: the library mark is written to the play state when it changes, so a play state that is
 * newer and disagrees was changed by a player (finished, or marked in a Jellyfin client).
 */
export function reconcileWatched(
  library: { watchedAt: string | null; updatedAt: string } | null,
  playback: PlayedMark | null,
): 'watch' | 'unwatch' | null {
  if (!playback) return null
  if (!library) return playback.played ? 'watch' : null
  if (library.updatedAt >= playback.updatedAt) return null
  const watched = library.watchedAt !== null
  if (playback.played === watched) return null
  return playback.played ? 'watch' : 'unwatch'
}

/** A place shorter than this is not worth resuming (the web player's rule as well). */
export const RESUME_MIN_TICKS = 30 * TICKS_PER_SECOND

/**
 * Whether a play state is somewhere to continue from: started past the first half minute, not
 * finished, and short of the share that counts as watched.
 */
export function isResumable(state: { positionTicks: number; isPlayed: boolean }, runtimeTicks: number | null): boolean {
  if (state.isPlayed || state.positionTicks < RESUME_MIN_TICKS) return false
  return !runtimeTicks || state.positionTicks < runtimeTicks * PLAYED_SHARE
}

/** An episode's numbers with the person's play state in it. */
export interface EpisodePlayRow {
  seasonNumber: number
  episodeNumber: number
  /** Null when the person never played it. */
  state: { positionTicks: number; isPlayed: boolean; updatedAt: string } | null
}

/**
 * The episode a series goes on with: the one last played while unfinished, else the first
 * unwatched episode after it in season and episode order (specials only follow specials). Null
 * before anything was played, or when every later episode is watched.
 */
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

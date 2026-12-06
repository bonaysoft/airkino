import type { MediaVersion, SeasonAvailability } from '@shared/types/views'
import { canPlayInBrowser, chosenVersion } from '@/lib/title-action'

/** How the web plays one episode, decided like a film's primary action. */
export type EpisodePlay =
  | { kind: 'play'; version: MediaVersion }
  | { kind: 'playExternal'; version: MediaVersion }
  /** Still downloading, and this member may watch it as it arrives. */
  | { kind: 'playNow'; stream: string; progress: number | null }
  | { kind: 'unavailable' }

export function episodePlay(
  season: SeasonAvailability | undefined,
  episodeNumber: number,
  versionId?: string | null,
  canPlay: (version: MediaVersion) => boolean = canPlayInBrowser,
): EpisodePlay {
  const episode = season?.episodes.find((candidate) => candidate.episodeNumber === episodeNumber)
  if (!episode) return { kind: 'unavailable' }
  const version = chosenVersion(episode.versions, versionId, canPlay)
  if (version) return canPlay(version) ? { kind: 'play', version } : { kind: 'playExternal', version }
  const download = episode.download
  if (download?.playable && download.links) {
    const progress = season?.downloads.find((candidate) => candidate.id === download.downloadId)?.progress ?? null
    return { kind: 'playNow', stream: download.links.stream, progress }
  }
  return { kind: 'unavailable' }
}

/** Whether the web player can play an episode now (in the browser, or while it downloads). */
export function playsOnWeb(play: EpisodePlay): boolean {
  return play.kind === 'play' || play.kind === 'playNow'
}

/** The next episode of the season the web player can play, after the given one. */
export function nextPlayableEpisode(season: SeasonAvailability | undefined, episodeNumber: number): number | null {
  if (!season) return null
  const later = season.episodes
    .map((episode) => episode.episodeNumber)
    .filter((number) => number > episodeNumber)
    .sort((a, b) => a - b)
  return later.find((number) => playsOnWeb(episodePlay(season, number))) ?? null
}

/** The web player's address for an episode. */
export function episodeWatchPath(tmdbId: number, seasonNumber: number, episodeNumber: number): string {
  return `/watch/tv/${tmdbId}/${seasonNumber}/${episodeNumber}`
}

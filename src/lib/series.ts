import type {
  AvailabilityRequest,
  EpisodePlayback,
  MediaDetails,
  MediaEpisode,
  MediaSeasonSummary,
  MediaVersion,
  SeasonAvailability,
  TitleAvailability,
} from '@shared/types'
import { episodeWatchPath } from '@/lib/episode-play'
import { canResume } from '@/lib/players'
import { canPlayInBrowser, chosenVersion } from '@/lib/title-action'

/** TMDB's statuses for a series that still airs or will: new episodes are still to come. */
const AIRING_STATUSES = new Set(['Returning Series', 'In Production', 'Planned', 'Pilot'])

/** Whether new episodes of the series are still to come, so it can be followed. */
export function isAiring(media: Pick<MediaDetails, 'status'>): boolean {
  return media.status !== null && AIRING_STATUSES.has(media.status)
}

/** Today as YYYY-MM-DD in the reader's time zone, the form air dates take. */
export function localToday(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function hasAired(airDate: string | null, today: string): boolean {
  return airDate !== null && airDate !== '' && airDate <= today
}

/** The series' seasons in tab order: numbered seasons first, specials last. */
export function orderedSeasons(seasons: readonly MediaSeasonSummary[]): MediaSeasonSummary[] {
  return [...seasons].sort(
    (a, b) => (a.seasonNumber || Number.MAX_SAFE_INTEGER) - (b.seasonNumber || Number.MAX_SAFE_INTEGER),
  )
}

/** The newest numbered season that has started airing: the one following fetches new episodes of. */
export function latestAiredSeason(seasons: readonly MediaSeasonSummary[], today: string): number | null {
  const aired = seasons.filter((season) => season.seasonNumber > 0 && hasAired(season.airDate, today))
  return aired.length ? Math.max(...aired.map((season) => season.seasonNumber)) : null
}

/** How a season tab sums its episodes up under its name (series.html). */
export type SeasonSummary =
  | { kind: 'notAired' }
  | { kind: 'all'; total: number }
  | { kind: 'some'; total: number; held: number }
  | { kind: 'count'; total: number | null }

export function seasonSummary(
  season: MediaSeasonSummary,
  availability: TitleAvailability | undefined,
  today: string,
): SeasonSummary {
  const held = availability?.seasons.find((item) => item.seasonNumber === season.seasonNumber)?.episodeCount ?? 0
  if (!hasAired(season.airDate, today) && held === 0) return { kind: 'notAired' }
  const total = season.episodeCount
  if (held > 0 && total !== null && held >= total) return { kind: 'all', total }
  if (held > 0) return { kind: 'some', total: total ?? held, held }
  return { kind: 'count', total }
}

/** An open request counts as asked for; a rejected one does not hold the season. */
export function openSeasonRequest(
  availability: TitleAvailability | undefined,
  seasonNumber: number,
): AvailabilityRequest | null {
  return (
    availability?.requests.find(
      (request) =>
        request.seasonNumber === seasonNumber && (request.status === 'pending' || request.status === 'approved'),
    ) ?? null
  )
}

/** The member's season requests that fetch new episodes as they air. */
export function followedRequests(availability: TitleAvailability | undefined): AvailabilityRequest[] {
  return availability?.requests.filter((request) => request.follow && request.status !== 'rejected') ?? []
}

/**
 * What an episode row offers on its right (series.html): play it, play it while it downloads,
 * or say where it stands.
 */
export type EpisodeStatus =
  /** Watched to the end; the version is the one Play replays, when the library holds it. */
  | { kind: 'watched'; version: MediaVersion | null }
  /** Stopped part way, in the library: Resume with the time left. */
  | { kind: 'resume'; version: MediaVersion; positionSeconds: number; durationSeconds: number | null }
  /** In the library and the browser plays the chosen version: the version's quality, and Play. */
  | { kind: 'play'; version: MediaVersion; versionCount: number }
  /** In the library, but only an external player plays it. */
  | { kind: 'playExternal'; version: MediaVersion; versionCount: number }
  /** Downloading, and this member may watch it now. */
  | { kind: 'playNow'; stream: string; progress: number | null }
  /** Downloading, not playable yet for this member. */
  | { kind: 'downloading'; progress: number | null }
  /** Asked for and approved: waits for its release or its turn. */
  | { kind: 'queued' }
  /** Asked for and waiting for an administrator. */
  | { kind: 'awaitingApproval' }
  /** Not on air yet. */
  | { kind: 'notAired'; airDate: string | null }
  | { kind: 'none' }

export function episodeStatus(
  episode: Pick<MediaEpisode, 'episodeNumber' | 'airDate'>,
  season: SeasonAvailability | undefined,
  today: string,
  playback?: EpisodePlayback,
  canPlay: (version: MediaVersion) => boolean = canPlayInBrowser,
): EpisodeStatus {
  const own = season?.episodes.find((item) => item.episodeNumber === episode.episodeNumber)
  const state = own?.state ?? season?.otherEpisodes ?? 'none'
  const held = state === 'available' && own ? (chosenVersion(own.versions, null, canPlay) ?? null) : null
  // Where the member is in it comes first (series.html): Watched, or Resume with the time left.
  if (playback?.played) return { kind: 'watched', version: held }
  if (held && playback && canResume(playback.positionSeconds, playback.durationSeconds)) {
    return {
      kind: 'resume',
      version: held,
      positionSeconds: playback.positionSeconds,
      durationSeconds: playback.durationSeconds,
    }
  }
  if (held && own) {
    const versionCount = own.versions.length
    return canPlay(held)
      ? { kind: 'play', version: held, versionCount }
      : { kind: 'playExternal', version: held, versionCount }
  }
  if (state === 'downloading') {
    const download = own?.download ?? null
    const progress =
      season?.downloads.find((item) => item.id === download?.downloadId)?.progress ??
      season?.downloads[0]?.progress ??
      null
    if (download?.playable && download.links) return { kind: 'playNow', stream: download.links.stream, progress }
    return { kind: 'downloading', progress }
  }
  if (!hasAired(episode.airDate, today)) return { kind: 'notAired', airDate: episode.airDate }
  if (state === 'requested') {
    return season?.request?.status === 'pending' ? { kind: 'awaitingApproval' } : { kind: 'queued' }
  }
  return { kind: 'none' }
}

/** The episode the series' Play starts: the first one in the library of the first season holding any. */
export function firstPlayableEpisode(
  season: SeasonAvailability | undefined,
  canPlay: (version: MediaVersion) => boolean = canPlayInBrowser,
): { episodeNumber: number; version: MediaVersion } | null {
  for (const episode of season?.episodes ?? []) {
    const version = chosenVersion(episode.versions, null, canPlay)
    if (episode.state === 'available' && version) return { episodeNumber: episode.episodeNumber, version }
  }
  return null
}

/** Where the series' Play starts: the episode the member goes on with, else the first in the library. */
export interface SeriesStart {
  seasonNumber: number
  episodeNumber: number
  version: MediaVersion
  /** The member goes on from where they were, rather than starting the series. */
  resume: boolean
}

export function seriesStart(
  input: {
    upNext: { seasonNumber: number; episodeNumber: number } | null | undefined
    upNextSeason: SeasonAvailability | undefined
    firstSeasonNumber: number | null
    firstSeason: SeasonAvailability | undefined
  },
  canPlay: (version: MediaVersion) => boolean = canPlayInBrowser,
): SeriesStart | null {
  const { upNext } = input
  if (upNext) {
    const own = input.upNextSeason?.episodes.find((item) => item.episodeNumber === upNext.episodeNumber)
    const version = own?.state === 'available' ? chosenVersion(own.versions, null, canPlay) : undefined
    if (version) return { ...upNext, version, resume: true }
  }
  if (input.firstSeasonNumber === null) return null
  const first = firstPlayableEpisode(input.firstSeason, canPlay)
  return first ? { seasonNumber: input.firstSeasonNumber, ...first, resume: false } : null
}

/** The member's place in one episode, from the series' play state. */
export function episodePlayback(
  episodes: readonly EpisodePlayback[] | undefined,
  seasonNumber: number,
  episodeNumber: number,
): EpisodePlayback | undefined {
  return episodes?.find((item) => item.seasonNumber === seasonNumber && item.episodeNumber === episodeNumber)
}

/** The lowest numbered season with episodes in the library (specials only when nothing else). */
export function firstHeldSeason(availability: TitleAvailability | undefined): number | null {
  const held = (availability?.seasons ?? []).filter((season) => season.episodeCount > 0).map((s) => s.seasonNumber)
  if (held.length === 0) return null
  const numbered = held.filter((number) => number > 0)
  return numbered.length ? Math.min(...numbered) : 0
}

/** The web player's address for one episode, optionally for one version. */
export function watchEpisodePath(tmdbId: number, seasonNumber: number, episodeNumber: number, versionId?: string) {
  return `${episodeWatchPath(tmdbId, seasonNumber, episodeNumber)}${versionId ? `?file=${encodeURIComponent(versionId)}` : ''}`
}
